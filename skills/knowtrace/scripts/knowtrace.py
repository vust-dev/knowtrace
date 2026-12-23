"""KnowTrace Skill helper. Python 3.11+, standard library only."""

import argparse
import getpass
import hashlib
import http.client
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import tomllib
from datetime import datetime
from pathlib import Path
from time import monotonic
from typing import TypedDict, TypeGuard
from urllib.parse import urlencode, urlsplit
from uuid import UUID

PROFILE = Path.home() / ".config" / "knowtrace" / "login.json"


class Failure(Exception):
    def __init__(self, message, code="INVALID_REQUEST"):
        self.code = code
        super().__init__(message)


def skill_version() -> str:
    """从脚本所在的安装目录读取版本，避免误用当前仓库或远端服务的版本。"""
    number = r"(?:0|[1-9][0-9]*)"
    pattern = rf"{number}\.{number}\.{number}(?:-(?:alpha|beta|rc)\.{number})?"
    manifest = Path(__file__).resolve().parents[1] / "manifest.json"
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
        version = data.get("version") if isinstance(data, dict) else None
        if (
            isinstance(version, str)
            and re.fullmatch(pattern, version)
            and data.get("name") == "knowtrace"
        ):
            return version
    except (OSError, ValueError):
        pass
    raise Failure(
        "manifest.json 缺失或无效，请重新安装完整的 KnowTrace Skill 目录",
        "INVALID_MANIFEST",
    )


def store(path, content):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(
        dir=path.parent, delete=False, mode="w", encoding="utf8"
    ) as f:
        try:
            f.write(content)
            f.close()
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)


def origin(url, allow_http):
    u = urlsplit(url)
    if (
        u.scheme not in {"https", "http"}
        or not u.hostname
        or u.username is not None
        or u.path not in ("", "/")
        or u.query
        or u.fragment
    ):
        raise Failure("地址仅包含协议、主机和端口")
    if (
        u.scheme == "http"
        and u.hostname not in {"127.0.0.1", "localhost", "::1"}
        and not allow_http
    ):
        raise Failure("HTTP 会明文传输凭证，请使用 HTTPS，确认风险后可用 --allow-http")
    return f"{u.scheme}://{u.netloc}"


def multipart(path):
    boundary = secrets.token_hex(24)
    filename = re.sub(r'[\r\n"\\]', "_", path.name)
    header = f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\nContent-Type: application/octet-stream\r\n\r\n'
    return (
        header.encode() + path.read_bytes() + f"\r\n--{boundary}--\r\n".encode(),
        "multipart/form-data; boundary=" + boundary,
    )


class Client:
    def __init__(self, url: str, key: str | None) -> None:
        if not key:
            raise Failure("请先登录或设置 KNOWTRACE_TOKEN")
        self.url = url
        self.headers = {"Authorization": "Bearer " + key, "X-KnowTrace": "1"}

    def call(
        self,
        path: str,
        method: str = "GET",
        data=None,
        *,
        output: Path | None = None,
        temporary_image: bool = False,
        timeout: float = 30,
        **params,
    ):
        """发送 API 请求，不向重定向地址转发凭证。"""
        u = urlsplit(self.url)
        host = u.hostname
        if not host:
            raise Failure("服务地址缺少主机名，请重新登录")
        conn_type = (
            http.client.HTTPSConnection
            if u.scheme == "https"
            else http.client.HTTPConnection
        )
        conn = conn_type(host, u.port, timeout=timeout)
        headers = self.headers.copy()
        payload = None
        if isinstance(data, Path):
            payload, headers["Content-Type"] = multipart(data)
        elif data is not None:
            payload = json.dumps(data, ensure_ascii=False).encode()
            headers["Content-Type"] = "application/json"
        query = urlencode({k: v for k, v in params.items() if v is not None})
        try:
            conn.request(
                method,
                "/api/v1/" + path + ("?" + query if query else ""),
                payload,
                headers,
            )
            r = conn.getresponse()
            if 300 <= r.status < 400:
                raise Failure("不跟随重定向，请使用服务的最终地址")
            if (output is not None or temporary_image) and r.status == 200:
                if not r.getheader("Content-Type", "").startswith("image/"):
                    raise Failure("原图响应无效")
                raw = r.read(20 * 1024 * 1024 + 1)
                if not raw or len(raw) != int(r.getheader("Content-Length", "-1")):
                    raise Failure("图片不完整或超限")
                mime = r.getheader("Content-Type", "").split(";")[0]
                if output is None:
                    suffix = {
                        "image/png": ".png",
                        "image/jpeg": ".jpg",
                        "image/webp": ".webp",
                        "image/gif": ".gif",
                    }.get(mime)
                    if not suffix:
                        raise Failure("图片格式不支持")
                    fd, name = tempfile.mkstemp(
                        prefix="knowtrace-image-", suffix=suffix
                    )
                    output = Path(name)
                else:
                    fd = os.open(
                        output,
                        os.O_WRONLY
                        | os.O_CREAT
                        | os.O_EXCL
                        | getattr(os, "O_BINARY", 0),
                        0o600,
                    )
                try:
                    with os.fdopen(fd, "wb") as dest:
                        dest.write(raw)
                except OSError:
                    output.unlink(missing_ok=True)
                    raise
                return {"path": str(output), "bytes": len(raw), "content_type": mime}
            try:
                result = json.loads(r.read())
            except ValueError:
                raise Failure(f"服务地址或响应无效 (HTTP {r.status})") from None
            if r.status >= 400:
                raise Failure(
                    result.get("message", "请求失败"), result.get("code", str(r.status))
                )
            if "/rooms/" in path and isinstance(result, dict):
                for item in result.get("items", [result]):
                    if "image_ids" in item:
                        item["image_count"] = len(item.pop("image_ids"))
            return result
        finally:
            conn.close()

    def get_records(self, path: str, **params) -> list[dict[str, object]]:
        """校验列表接口的响应，避免将对象的键误当成记录。"""
        result = self.call(path, **params)
        if not isinstance(result, list) or not all(isinstance(x, dict) for x in result):
            raise Failure("服务返回的记录列表无效")
        return result


DOCUMENT_STATUSES = {
    "active": "有效",
    "deprecated": "已废弃",
    "archived": "已归档",
    "draft": "草稿",
}
ROLES = {"owner": "所有者", "editor": "编辑者", "viewer": "只读"}
SCOPES = {
    "read": "读取知识库",
    "workspace:create": "创建工作空间",
    "project:create": "创建项目",
    "doc:create": "创建文章",
    "doc:update": "更新文章",
    "doc:delete": "删除文章",
    "folder:manage": "管理目录",
    "memo:manage": "管理备忘",
    "memo:delete": "删除备忘",
    "room:read": "查看协作室",
    "room:send": "协作室发言",
    "room:manage": "管理协作室",
    "context:manage": "管理项目记忆",
    "annotation:read": "读取个人批注",
    "annotation:manage": "管理个人批注",
    "doc:image": "读取文章图片",
    "attachment:upload": "上传附件",
}


def repository_binding():
    cwd = Path.cwd()
    for directory in [cwd, *cwd.parents]:
        if (directory / ".git").exists():
            return directory / ".knowtrace.toml"
    return None


def binding():
    path = repository_binding()
    if path is None:
        raise Failure(
            "绑定需要 Git 仓库。在对话中可用 --project 项目ID 指定项目，无需绑定。"
        )
    return path


def binding_git_status(path, first_binding):
    def git(*args):
        return subprocess.run(
            ["git", *args, "--", path.name],
            cwd=path.parent,
            check=False,
            capture_output=True,
            timeout=5,
        )

    ignore = path.parent / ".gitignore"
    try:
        tracked = git("ls-files", "--cached")
        if tracked.returncode:
            return "无法检查 Git 跟踪状态，请自行确认"
        if tracked.stdout:
            return "已被 Git 跟踪，未取消跟踪，请确认是否需要共享"
        ignored = git("check-ignore", "-q")
        if ignored.returncode == 0:
            return "已有忽略规则，无需修改"
        if ignored.returncode != 1:
            return "无法检查 Git 忽略规则，请自行确认"
    except (OSError, subprocess.TimeoutExpired):
        return "无法运行 Git，请自行确认是否忽略绑定文件"

    if not first_binding:
        return "当前未忽略，重新绑定保留原有规则"
    if ignore.is_symlink():
        return ".gitignore 是符号链接，未修改，请自行处理"
    if not ignore.is_file():
        return "未找到 .gitignore，请自行决定是否忽略绑定文件"
    try:
        with ignore.open("r+b") as f:
            content = f.read()
            newline = b"\r\n" if b"\r\n" in content else b"\n"
            prefix = b""
            if content and not content.endswith(b"\n"):
                prefix += newline
            if content and content.splitlines()[-1].strip():
                prefix += newline
            rule = b"# KnowTrace project binding" + newline + b"/.knowtrace.toml"
            f.write(prefix + rule + newline)
    except OSError:
        return "无法更新 .gitignore，请自行检查忽略规则"
    return "已添加至 .gitignore"


def project_label(project):
    return f"{project['workspace_name']} / {project['name']}"


def project_descriptions(project: dict[str, str]) -> list[str]:
    """仅展示服务端已授权的描述，旧服务未返回时保持原输出。"""
    return [
        f"{label}    {project[key]}"
        for key, label in (
            ("workspace_description", "空间描述"),
            ("description", "项目描述"),
        )
        if project.get(key)
    ]


def project_list(projects, show_ids=False):
    lines = [f"已授权项目（{len(projects)}）"]
    for index, project in enumerate(projects, 1):
        role = project["role"]
        lines.append(f"  {index}. {project_label(project)}  ·  {ROLES.get(role, role)}")
        if show_ids:
            lines.append(f"     项目 ID  {project['id']}")
            lines.extend("     " + line for line in project_descriptions(project))
    return lines


def token_expiry(expiry: str | None) -> str:
    """登录和状态页均使用终端所在时区显示令牌到期时间。"""
    if not expiry:
        return "永不过期"
    return datetime.fromisoformat(expiry).astimezone().strftime("%Y-%m-%d %H:%M %z")


def account_summary(info, url):
    return [
        f"服务地址    {url}",
        f"当前用户    {info['username']}",
        f"令牌有效期  {token_expiry(info['expires_at'])}",
    ]


def binding_details(projects) -> tuple[dict[str, str] | None, list[str]]:
    """供终端展示已核实的绑定或操作提示，失效绑定不会自动切换到其他项目。"""
    path = repository_binding()
    if path and (path.exists() or path.is_symlink()):
        try:
            return bound_project(path, projects), []
        except Failure as exc:
            return None, [str(exc)]
        except (KeyError, ValueError, TypeError, OSError):
            return None, ["当前绑定不可用，请核对授权或运行 project use 重新选择项目。"]
    location = "当前仓库尚未绑定。" if path else "当前目录不在 Git 仓库中。"
    return None, [location + "在对话中选择项目无需绑定。", project_hint(projects)]


def project_hint(projects):
    """给出本次选择项目的方法，避免暗示必须修改工作目录。"""
    if not projects:
        return "没有可用项目，请核对账号和项目授权。"
    if len(projects) == 1:
        return f"可直接选择「{project_label(projects[0])}」，或在命令中使用 --project 项目ID。"
    return (
        "请运行 project list 查看可用项目，并用 --project 项目ID 指定本次操作的项目。"
    )


def account_output(info, url: str, login: bool) -> str:
    """格式化账号信息，未识别的权限保留服务端返回的原名。"""
    scopes: list[str] = info["scopes"]
    lines = ["登录成功" if login else "当前登录信息", "", *account_summary(info, url)]
    projects = info["projects"]
    lines.extend(["", *project_list(projects)])
    lines.extend(["", "令牌权限", "  " + "、".join(SCOPES.get(k, k) for k in scopes)])
    if login:
        lines.extend(
            [
                "",
                "登录信息已保存。"
                if not os.getenv("KNOWTRACE_TOKEN")
                else "服务地址已保存，令牌由 KNOWTRACE_TOKEN 提供。",
            ]
        )
    project, hints = binding_details(projects)
    if project:
        hints = [
            f"仓库绑定    {project_label(project)}",
            *project_descriptions(project),
        ]
    lines.extend(["", *hints])
    return "\n".join(lines)


def status_output(info, api: Client, project_id: str | None) -> str:
    """分组展示连接状态和当前项目，仅在支持颜色的交互终端使用 ANSI 样式。"""
    color = (
        sys.stdout.isatty()
        and "NO_COLOR" not in os.environ
        and os.getenv("TERM") != "dumb"
    )

    def style(text: str, code: str) -> str:
        """只修饰固定标题和状态，避免颜色控制码参与列宽计算。"""
        return f"\033[{code}m{text}\033[0m" if color else text

    def field(label: str, value: str, code: str = "") -> str:
        """标签均为双列汉字，描述的续行与首行值对齐，并过滤终端控制字符。"""
        value_column = 14
        text = ("\n" + " " * value_column).join(
            re.sub(r"[\x00-\x1f\x7f-\x9f]", "", line.expandtabs(4))
            for line in value.splitlines()
        )
        padding = " " * (value_column - 2 - len(label) * 2)
        return f"  {label}{padding}{style(text, code) if code else text}"

    if project_id:
        project = choose(info["projects"], project_id, False)
        hints = []
    else:
        project, hints = binding_details(info["projects"])
    remote = server_version(api)
    lines = [
        style(f"KnowTrace Skill  v{skill_version()}", "1"),
        "",
        field("登录状态", "已登录", "32"),
        field("服务地址", api.url),
        field("服务版本", f"v{remote.removeprefix('v')}" if remote else "未知"),
        field("当前用户", info["username"]),
        field("令牌有效期", token_expiry(info["expires_at"])),
        "",
    ]
    if project:
        lines.append(field("工作空间", project["workspace_name"]))
        if project.get("workspace_description"):
            lines.append(field("空间描述", project["workspace_description"]))
        lines.append(field("当前项目", project["name"]))
        if project.get("description"):
            lines.append(field("项目描述", project["description"]))
        role = project["role"]
        lines.append(field("项目角色", ROLES.get(role, role)))
        lines.append(field("选择方式", "本次指定" if project_id else "仓库绑定"))
    else:
        lines.append(field("选择方式", "未选择", "33"))
        lines.extend("  " + hint for hint in hints)
    return "\n".join(lines)


def human_output(args, result):
    if isinstance(result, str):
        return result
    if args.command == "logout":
        return "已退出登录，已清除本地登录信息。"
    if args.command == "init" or (args.command == "project" and args.action == "use"):
        return (
            f"项目绑定成功\n\n工作空间    {result['workspace_name']}\n"
            f"知识项目    {result['name']}\n绑定文件    .knowtrace.toml\n"
            f"Git 跟踪    {result['git_status']}"
        )
    if args.command == "project" and args.action == "list":
        return "\n".join(project_list(result, show_ids=True))
    if args.command == "workspace" and args.action == "list":
        return "\n".join(
            [
                f"可用工作空间（{len(result)}）",
                *(f"  {w['name']}  ·  {w['id']}" for w in result),
            ]
        )
    if args.command in ("workspace", "project") and args.action == "create":
        kind = "工作空间" if args.command == "workspace" else "项目"
        return f"已创建{kind} {result['name']}\n{kind} ID  {result['id']}"
    return json.dumps(result, ensure_ascii=False, indent=2)


def choose(projects, key, interactive):
    if interactive and not projects:
        raise Failure("没有可用项目，请先创建项目或获取项目授权")
    if interactive and not key:
        print(*project_list(projects), sep="\n")
        while True:
            answer = input("请选择项目序号（回车取消）> ").strip()
            if not answer:
                raise Failure("已取消，未修改仓库绑定")
            if (
                answer.isdecimal()
                and len(answer) <= len(str(len(projects)))
                and 1 <= int(answer) <= len(projects)
            ):
                return projects[int(answer) - 1]
            print(f"请输入 1 到 {len(projects)} 之间的序号。")
    matches = [p for p in projects if key and (p["id"] == key or p["name"] == key)]
    if len(matches) != 1:
        raise Failure(
            "项目未指定、不可用或重名，请用 project list 核对后传入 --project ID"
        )
    return matches[0]


def ident(value):
    return str(UUID(value))


def parent(value):
    return None if value == "root" else ident(value)


def body(path):
    return sys.stdin.read() if path == "-" else Path(path).read_text(encoding="utf8")


def bounded(value: str, label: str, limit: int) -> str:
    """多行内容按码点计数，原文和引用偏移保持不变。"""
    if len(value) > limit:
        raise Failure(
            f"{label}不能超过 {limit} 个字符，当前 {len(value)} 个字符", "INVALID_INPUT"
        )
    return value


def single_line(value: str, label: str, limit: int, *, optional: bool = False) -> str:
    """创建和编辑均按码点校验单行字段。"""
    if re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]", value):
        raise Failure(f"{label}不能包含换行或控制字符", "INVALID_INPUT")
    value = value.strip()
    if not optional and not value:
        raise Failure(f"{label}不能为空", "INVALID_INPUT")
    return bounded(value, label, limit)


def markdown(title, url, image=False):
    title = " ".join(title.splitlines())
    title = re.sub(r"([\\\[\]*_`~<>])", r"\\\1", title)
    return ("!" if image else "") + f"[{title}]({url})"


def article(api, row):
    return {
        **row,
        "url": api.url + "/#/doc/" + row["id"],
        "base_revision_id": row["current_revision_id"],
    }


def document_fields(a: argparse.Namespace) -> dict[str, object]:
    """只收集显式提供的文章字段，避免更新时覆盖未指定的内容。"""
    data = {}
    for name in (
        "title",
        "status",
        "product_version",
        "tags",
        "effective_at",
        "change_summary",
    ):
        value = getattr(a, name)
        if value is not None:
            data[name] = None if name == "effective_at" and value == "" else value
    for key, label, limit in (
        ("title", "文章标题", 180),
        ("product_version", "产品版本号", 64),
        ("change_summary", "变更摘要", 500),
    ):
        if key in data:
            data[key] = single_line(
                getattr(a, key), label, limit, optional=key != "title"
            )
    if a.tags is not None:
        data["tags"] = [single_line(tag, "标签", 32) for tag in a.tags]
    if a.folder:
        data["folder_id"] = parent(a.folder)
    if a.file:
        data["content"] = body(a.file)
    return data


def article_images(api: Client, a: argparse.Namespace, scopes: list[str]):
    """按修订和正文位置访问图片，不请求 Markdown 中的任意 URL。"""
    if not api.call("capabilities").get("document_images"):
        raise Failure("当前服务尚不支持文章图片读取，请先升级服务端")
    if "doc:image" not in scopes:
        raise Failure("令牌缺少「读取文章图片」权限，请在 AI 接入中授权")
    path = "documents/" + a.id + "/images"
    if a.action == "images":
        index = api.call(path, revision_id=a.revision)
        sizes = index.get("image_sizes", {})
        for item in index["items"]:
            item["dimensions"] = sizes.get(item.get("id"))
        return {
            "revision_id": index["revision_id"],
            "revision_number": index["revision_number"],
            "count": len(index["items"]),
            "items": index["items"],
        }
    if a.position < 1:
        raise Failure("图片位置从 1 开始")
    return api.call(
        path + "/content",
        revision_id=a.revision,
        position=a.position,
        preview=None if a.original else a.preview or 640,
        output=a.output,
        temporary_image=a.output is None,
    )


def document(api: Client, a: argparse.Namespace, base: str):
    """创建文章时直接提交，操作已有文章时使用文章 ID 定位资源。"""
    op = a.action
    if op == "list":
        return api.call(base + "documents")
    if op == "create":
        return article(api, api.call(base + "documents", "POST", document_fields(a)))

    path = "documents/" + a.id
    if op == "history":
        return api.call(path + "/revisions")
    if op == "revision":
        return api.call(path + "/revisions/" + a.revision)
    if op == "backlinks":
        return api.call(path + "/backlinks")
    if op in ("get", "link") and a.shared:
        if not api.call("capabilities").get("workspace_knowledge"):
            raise Failure("当前服务不支持关联知识")
        if getattr(a, "revision", None):
            raise Failure("固定历史修订请使用原项目授权查询")
        path = base + "shared/" + a.id
    row = api.call(path)
    if op == "get":
        result = article(api, row)
        if row.get("status") in ("deprecated", "archived", "draft"):
            label = DOCUMENT_STATUSES[row["status"]]
            result["warning"] = f"文章状态为「{label}」，请核对现行规范后再采用。"
        return result
    if op == "link":
        title = row["title"]
        link = "/#/doc/" + a.id
        if a.revision:
            revision = api.call(path + "/revisions/" + a.revision)
            title = f"{revision['title']} · R{revision['revision_number']}"
            link += "?revision=" + a.revision
        return {"markdown": markdown(title, link), "url": api.url + link}
    if op == "delete":
        api.call(path, "DELETE", base_revision_id=a.base)
        return {
            "id": a.id,
            "title": row["title"],
            "revision_number": row["revision_number"],
            "base_revision_id": a.base,
            "backlinks": row["backlinks"],
            "trashed": True,
        }
    data = document_fields(a)
    data.setdefault("title", row["title"])
    data["base_revision_id"] = a.base
    return article(api, api.call(path, "PATCH", data))


def folders(api, a, base):
    path = base + "folders"
    if a.action == "create":
        return api.call(
            path,
            "POST",
            {
                "name": single_line(a.name, "目录名称", 64),
                "parent_id": parent(a.parent),
            },
        )
    if a.action == "delete":
        return api.call("folders/" + a.id, "DELETE")
    rows = api.call(path)
    if a.action == "list":
        return rows
    if a.action == "tree":
        children = {}
        for row in rows:
            row["children"] = children.setdefault(row["id"], [])
            children.setdefault(row["parent_id"], []).append(row)
        return children.get(None, [])
    row = find(rows, a.id)
    data = {k: row[k] for k in ("parent_id", "name", "sort_order")}
    if a.action == "rename":
        data["name"] = single_line(a.name, "目录名称", 64)
    else:
        data["parent_id"] = parent(a.parent)
    return api.call("folders/" + a.id, "PATCH", data)


def find(rows, key):
    for row in rows:
        if row["id"] == key:
            return row
    raise Failure("当前项目中找不到目标", "NOT_FOUND")


def project_context(api: Client, a: argparse.Namespace, base: str, scopes: list[str]):
    """一次只处理当前项目，进度由调用方按会话保存，禁止自动覆写并发基准。"""
    path = base + "context"
    if not api.call("capabilities").get("project_context"):
        raise Failure("当前服务不支持项目记忆，请使用普通知识检索", "UNSUPPORTED")
    if (a.action or a.manage) and "context:manage" not in scopes:
        raise Failure("请在令牌设置中授权管理项目记忆", "MISSING_SCOPE")
    if a.action:
        if a.manage or a.changes or a.refresh or a.list_only or a.cursor:
            raise Failure("管理操作不能与读取选项同时使用", "INVALID_ARGUMENTS")
        if a.action == "history":
            return api.call(path + "/history", before=a.before)
        data = {"base_version": a.version, "base_revision_id": a.revision}
        target = path + "/entries/" + a.document
        if a.action == "remove":
            return api.call(target, "DELETE", **data)
        if a.action in ("disable", "enable", "review"):
            if a.action == "review":
                data["review"] = True
            else:
                data["enabled"] = a.action == "enable"
        else:
            if getattr(a, "summary", None) is not None:
                bounded(a.summary, "记忆摘要", 500)
            for key in ("strategy", "summary", "sort_order"):
                value = getattr(a, key)
                if value is not None:
                    data[key] = value
            if a.action == "add":
                data["document_id"] = a.document
                return api.call(path + "/entries", "POST", data)
        return api.call(target, "PATCH", data)
    if a.cursor and not a.changes:
        raise Failure("--cursor 仅可与 --changes 一起使用", "INVALID_ARGUMENTS")
    if a.changes and a.cursor:
        result = api.call(path + "/changes", cursor=a.cursor)
    else:
        mode = "manage" if a.manage else "list" if a.list_only else "full"
        result = api.call(path, mode=mode)
        if a.changes:
            result["rebuild"] = "未提供本会话游标，本次返回全量记忆，请整体替换"
    for entry in result["entries"]:
        entry["url"] = api.url + "/#/doc/" + ident(entry["document_id"])
    if not result["complete"]:
        result["warning"] = "正文或摘要超限，未加载项见 omitted，请分篇核对或调整策略"
    return result


def context_parser(commands):
    """将清单、增量和显式写操作分开，写操作要求传入已核对的基准。"""
    parser = commands.add_parser("context", help="读取、刷新或管理项目记忆")
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument(
        "--list", dest="list_only", action="store_true", help="仅查看有效清单"
    )
    modes.add_argument("--manage", action="store_true", help="查看含停用项的管理清单")
    modes.add_argument("--refresh", action="store_true", help="重新读取完整记忆")
    modes.add_argument(
        "--changes", action="store_true", help="读取本会话增量，缺少游标则全量重建"
    )
    parser.add_argument("--cursor", help="本会话已应用的 next_cursor")
    actions = parser.add_subparsers(dest="action")
    history = actions.add_parser("history", help="查看管理记录")
    history.add_argument("--before", type=int, help="读取指定配置序号之前的记录")
    for name in ("add", "update", "enable", "disable", "review", "remove"):
        action = actions.add_parser(name)
        action.add_argument("document", type=ident)
        action.add_argument(
            "--version", type=int, required=True, help="当前 config_version"
        )
        action.add_argument(
            "--revision", type=ident, required=True, help="核对过的文章修订 ID"
        )
        if name in ("add", "update"):
            action.add_argument("--strategy", choices=["on_demand", "always"])
            action.add_argument("--summary", help="按需读取时必填，最多 500 字符")
            action.add_argument("--order", dest="sort_order", type=int)


def annotation(api: Client, a: argparse.Namespace, scopes: list[str]):
    """默认限定当前选定项目。显式跨项目仅允许列表读取，写入始终检查版本。"""
    try:
        capabilities = api.call("capabilities")
    except Failure as exc:
        if exc.code == "NOT_FOUND" or "HTTP 404" in str(exc):
            raise Failure(
                "当前服务未提供批注能力查询，请核对服务版本", "UNSUPPORTED"
            ) from exc
        raise
    if not capabilities.get("annotation_tokens"):
        raise Failure("当前服务不支持令牌访问批注", "UNSUPPORTED")
    if "annotation:read" not in scopes:
        raise Failure("请在令牌设置中授权读取个人批注", "MISSING_SCOPE")
    if a.action not in ("get", "list") and "annotation:manage" not in scopes:
        raise Failure("请在令牌设置中授权管理个人批注", "MISSING_SCOPE")

    def links(row):
        """阅读链接指向当前文章及创建批注时的固定修订。"""
        url = (
            api.url
            + "/#/doc/"
            + ident(row["document_id"])
            + "?annotation="
            + ident(row["id"])
        )
        return {
            **row,
            "url": url,
            "revision_url": url + "&revision=" + ident(row["revision_id"]),
        }

    if a.action == "list":
        data = api.call(
            "annotations",
            q=a.query,
            status=a.status,
            document_id=a.document,
            page=a.page,
            sort=a.sort,
        )
        data["items"] = [links(row) for row in data["items"]]
        return data
    if a.action == "get":
        return links(api.call("annotations/" + a.id))
    data = {}
    if a.operation_id:
        data["operation_id"] = a.operation_id
    if a.action == "create":
        data.update(
            content=bounded(body(a.file), "批注正文", 10000), revision_id=a.revision
        )
        if (a.quote is None) != (a.start is None):
            raise Failure("划词批注需同时提供 --quote 和 --start")
        if a.quote is not None:
            data.update(
                quote=bounded(a.quote, "批注摘录", 2000),
                start_offset=a.start,
                anchor_format=1,
            )
        return links(api.call(f"documents/{a.document}/annotations", "POST", data))
    path = "annotations/" + a.id
    data["version"] = a.version
    if a.action == "delete":
        return api.call(path, "DELETE", data)
    if a.action == "update":
        data["content"] = bounded(body(a.file), "批注正文", 10000)
    else:
        data["status"] = "resolved" if a.action == "resolve" else "pending"
    return links(api.call(path, "PATCH", data))


def memo(api, a, base):
    """列表默认只查待整理，按 ID 操作时也允许访问已归档备忘。"""
    path = base + "memos"
    if a.action == "create":
        return api.call(
            path,
            "POST",
            {"title": single_line(a.title, "备忘标题", 180), "content": body(a.file)},
        )
    if a.action == "convert":
        if bool(a.document) != bool(a.base) or (a.document and a.folder):
            raise Failure("追加需同时传 --document 和 --base，新建可指定 --folder")
        data = {
            "document_id": a.document,
            "base_revision_id": a.base,
            "folder_id": a.folder,
        }
        return article(api, api.call("memos/" + a.id + "/convert", "POST", data))
    if a.action == "delete":
        return api.call("memos/" + a.id, "DELETE")
    if a.action == "list":
        return api.call(path, status=a.status)
    row = find(api.call(path, status="all"), a.id)
    if a.action == "get":
        return row
    data = {k: row[k] for k in ("title", "content", "status")}
    if a.action == "update":
        if a.title is not None:
            data["title"] = single_line(a.title, "备忘标题", 180)
        if a.file:
            data["content"] = body(a.file)
    else:
        data["status"] = "archived" if a.action == "archive" else "inbox"
    return api.call("memos/" + a.id, "PATCH", data)


def attachment(api, a, base):
    path = base + "attachments"
    if a.action == "list":
        return api.call(path)
    row = (
        api.call(path, "POST", a.file)
        if a.action == "upload"
        else find(api.call(path), a.id)
    )
    link = "/api/v1/attachments/" + row["id"] + "/content"
    return {
        **row,
        "markdown": markdown(
            row["original_filename"], link, row["content_type"].startswith("image/")
        ),
    }


def binding_target(path: Path) -> dict[str, str]:
    """解析绑定信息，项目和空间权限仍由授权列表校验。"""
    return tomllib.loads(path.read_text(encoding="utf8"))["project"]


def bound_project(path, projects):
    target = binding_target(path)
    for project in projects:
        if project["id"] != target["project_id"]:
            continue
        if project["workspace_id"] != target["workspace_id"]:
            raise Failure(
                f"项目所属空间已变更，当前项目为「{project_label(project)}」。"
                f"请确认后运行 project use --project {ident(project['id'])} 重新绑定。",
                "PROJECT_MOVED",
            )
        return project
    raise Failure("当前绑定不可用，请核对项目授权或使用 project use 重新绑定")


def room_parser(commands):
    """房间操作显式指定身份，多个仓库无需共享本地状态。"""
    room = commands.add_parser("room", help="项目协作室与跨仓库联调")
    actions = room.add_subparsers(dest="action", required=True)
    for name in (
        "list",
        "create",
        "join",
        "members",
        "read",
        "wait",
        "images",
        "image",
        "ack",
        "send",
        "leave",
        "archive",
        "unarchive",
        "publish",
    ):
        cmd = actions.add_parser(name)
        if name not in ("list", "create"):
            cmd.add_argument("room_id", type=ident)
        if name in ("list", "create", "join"):
            cmd.add_argument("--name", required=name != "list")
        if name == "join":
            cmd.add_argument("--duty", default="")
        if name not in ("list", "create", "join", "archive", "unarchive"):
            cmd.add_argument("--member", type=ident, required=True)
        if name in ("read", "wait"):
            cmd.add_argument("--after", type=int)
            if name == "wait":
                cmd.add_argument(
                    "--timeout", type=int, default=60, help="总等待秒数，1 至 1800"
                )
            else:
                cmd.add_argument("--before", type=int)
                cmd.add_argument(
                    "--positions", type=int, nargs="+", help="按序号回查普通消息"
                )
        if name in ("images", "image"):
            cmd.add_argument("--position", type=int, required=name == "image")
        if name == "image":
            cmd.add_argument("--number", type=int, required=True)
            cmd.add_argument("--output", type=Path, required=True)
            cmd.add_argument("--snapshot", help="用户确认的清单摘要")
        if name == "ack":
            cmd.add_argument("--position", type=int, required=True)
        if name in ("send", "publish"):
            cmd.add_argument(
                "--operation-id",
                type=ident,
                required=True,
                help="本次操作 UUID，重试时复用",
            )
            cmd.add_argument(
                "--file", required=name == "publish", help="正文文件或 - 读取标准输入"
            )
        if name == "send":
            cmd.add_argument("--image", type=Path, action="append", default=[])
            cmd.add_argument("--mention", type=ident, action="append", default=[])
            cmd.add_argument("--reply-to", type=ident)
            cmd.add_argument(
                "--reference",
                action="append",
                default=[],
                metavar="文章ID[:修订ID]",
                help="在末尾引用文章，可重复。默认锁定发送时的版本",
            )
        if name == "publish":
            cmd.add_argument("--positions", type=int, nargs="+", required=True)
            cmd.add_argument("--title")
            cmd.add_argument("--folder", type=ident)
            cmd.add_argument("--document", type=ident)
            cmd.add_argument("--base", type=ident)


class RoomImage(TypedDict):
    """统计和定位协作室图片所需的元数据。"""

    id: str
    size: int
    width: int
    height: int
    position: int
    ordinal: int


def valid_room_images(images: list[dict[str, object]]) -> TypeGuard[list[RoomImage]]:
    """校验统计字段，同时保留快照摘要所需的完整原始记录。"""
    fields = ("size", "width", "height", "position", "ordinal")
    return all(
        isinstance(image.get("id"), str)
        and all(type(image.get(field)) is int for field in fields)
        for image in images
    )


def room_command(api: Client, a: argparse.Namespace, base: str):
    """等待按总时限分段，读取与已读确认分离，超时不隐式推进游标。"""
    capabilities = api.call("capabilities")
    if (
        a.action in ("images", "image") or getattr(a, "image", None)
    ) and not capabilities.get("room_images"):
        raise Failure("服务未启用协作室图片，已停止操作")
    if not capabilities.get("rooms"):
        raise Failure("当前服务不支持协作室，可继续使用文章联调", "UNSUPPORTED")
    path = base + "rooms"
    if a.action == "list":
        return api.call(path, name=a.name)
    if a.action == "create":
        return api.call(path, "POST", {"name": single_line(a.name, "协作室名称", 80)})
    path += "/" + a.room_id + "/"
    if a.action in ("archive", "unarchive"):
        return api.call(path + a.action, "POST")
    if a.action == "join":
        return api.call(
            path + "join",
            "POST",
            {
                "name": single_line(a.name, "智能体名称", 60),
                "duty": bounded(a.duty or "", "智能体职责", 200),
            },
        )
    data = {"member_id": a.member}
    if a.action in ("images", "image"):
        # 只列元数据。按消息或整个房间确认时，摘要绑定范围、成员和图片顺序。
        scope = a.position
        if a.action == "image" and a.snapshot and a.snapshot.startswith("room-"):
            scope = None
        images = api.get_records(path + "images", position=scope, **data)
        if not valid_room_images(images):
            raise Failure("协作室图片元数据无效")
        snapshot = ("room-" if scope is None else "message-") + hashlib.sha256(
            json.dumps([path, a.member, scope, images], sort_keys=True).encode()
        ).hexdigest()
        if a.action == "images":
            return {
                "count": len(images),
                "bytes": sum(x["size"] for x in images),
                "pixels": sum(x["width"] * x["height"] for x in images),
                "snapshot": snapshot,
                "positions": sorted({x["position"] for x in images})[:20],
                "notice": "未读取图片。全量读取前先向用户确认数量和范围。",
            }
        if a.snapshot and snapshot != a.snapshot:
            raise Failure("图片范围已改变，请重新统计并确认")
        selected = next(
            (
                x
                for x in images
                if x["position"] == a.position and x["ordinal"] + 1 == a.number
            ),
            None,
        )
        if not selected:
            raise Failure("指定图片不存在")
        return api.call(
            path + "images/" + ident(selected["id"]), output=a.output, **data
        )
    if a.action == "members":
        return api.call(path + "members", **data)
    if a.action == "leave":
        return api.call(path + "leave", "POST", data)
    if a.action == "ack":
        return api.call(path + "read", "POST", {**data, "position": a.position})
    if a.action == "read":
        if a.positions:
            if a.after is not None or a.before is not None:
                raise Failure("按序号回查不能同时指定分页游标")
            return api.call(
                path + "messages", positions=",".join(map(str, a.positions)), **data
            )
        return api.call(path + "messages", after=a.after, before=a.before, **data)
    if a.action == "wait":
        if not 1 <= a.timeout <= 1800:
            raise Failure("等待时限应为 1 至 1800 秒")
        end = monotonic() + a.timeout
        while True:
            remaining = end - monotonic()
            result = api.call(
                path + "messages",
                after=a.after,
                wait=min(20, max(0, int(remaining + 0.5))),
                **data,
            )
            if result["items"] or result["archived"] or end - monotonic() < 0.5:
                return {
                    **result,
                    "timed_out": not result["items"] and not result["archived"],
                }
    data.update(operation_id=a.operation_id, content=body(a.file) if a.file else "")
    if a.action == "send" and a.image:
        for file in a.image:
            if not file.is_file() or file.stat().st_size > 20 * 1024 * 1024:
                raise Failure("指定图片无效或超过 20 MiB")
        data["image_ids"] = [
            api.call(path + "images", "POST", file, member_id=a.member)["id"]
            for file in a.image
        ]
    if a.action == "send":
        if a.reference:
            # 使用 UTF-16 位置与 Web 文本框对齐，补充平面字符占两个单元。
            refs = []
            content = data["content"].strip()
            for number, value in enumerate(a.reference, 1):
                doc, sep, rid = value.partition(":")
                try:
                    ref = {"document_id": ident(doc)}
                    if sep:
                        ref["revision_id"] = ident(rid)
                except ValueError as exc:
                    raise Failure("请使用 文章ID 或 文章ID:修订ID 引用文章") from exc
                if content:
                    content += " "
                start = len(content.encode("utf-16-le")) // 2
                marker = f"#文章{number}"
                content += marker
                refs.append({**ref, "start": start, "end": start + len(marker)})
            data.update(content=content, article_refs=refs)
        bounded(data["content"], "协作室消息", 8000)
        return api.call(
            path + "messages",
            "POST",
            {**data, "mentions": a.mention, "reply_to": a.reply_to},
        )
    bounded(data["content"], "整理正文", 100000)
    result = api.call(
        path + "knowledge",
        "POST",
        {
            **data,
            "title": single_line(a.title, "文章标题", 180)
            if a.title is not None
            else None,
            "folder_id": a.folder,
            "document_id": a.document,
            "positions": a.positions,
            "base_revision_id": a.base,
        },
    )
    result["url"] = (
        api.url
        + "/#/doc/"
        + ident(result["document_id"])
        + "?revision="
        + ident(result["revision_id"])
    )
    return result


def search_knowledge(
    api: Client, a: argparse.Namespace, pid: str
) -> list[dict[str, object]]:
    """默认只检索有效文章，精确状态和全部状态都须由调用方显式选择。"""
    capabilities = api.call("capabilities")
    scoped = capabilities.get("workspace_knowledge")
    if not scoped and a.scope not in ("auto", "current"):
        raise Failure("服务不支持跨项目检索，未扩大查询范围", "UNSUPPORTED")
    params = {
        "q": a.query,
        "scope": a.scope if scoped else None,
        "project_id": pid,
        "offset": a.offset,
        "tag": a.tag,
    }
    if a.status is not None or a.kind in ("memo", "attachment"):
        return api.get_records(
            "search",
            **params,
            kind=a.kind,
            status=None if a.status == "all" else a.status,
        )
    if capabilities.get("active_documents_only"):
        return api.get_records(
            "search", **params, kind=a.kind, active_documents_only="true"
        )

    # 旧服务会忽略未知参数，按类型分别查询，避免先下载非有效文章再过滤。
    hits = api.get_records(
        "search", **params, kind=a.kind or "document", status="active"
    )
    if a.kind is None and not a.tag:
        for kind in ("memo", "attachment"):
            hits.extend(api.get_records("search", **params, kind=kind))
    return hits


def server_version(api: Client) -> str | None:
    """能力探测失败或旧版未声明版本时，仍可查看已核实的登录和授权信息。"""
    try:
        capabilities = api.call("capabilities", timeout=3)
    except (Failure, OSError, http.client.HTTPException):
        return None
    version = (
        capabilities.get("server_version") if isinstance(capabilities, dict) else None
    )
    return version if isinstance(version, str) and version else None


def run(a):
    if a.command == "version":
        version = skill_version()
        return {"skill_version": version} if a.json else f"KnowTrace Skill {version}"
    env = os.getenv("KNOWTRACE_TOKEN")
    if a.command == "logout":
        PROFILE.unlink(missing_ok=True)
        return {"logged_out": True}
    if a.command == "login":
        url = origin(a.url, a.allow_http)
        if not env and (a.json or not sys.stdin.isatty()):
            raise Failure("非交互登录需要 KNOWTRACE_TOKEN")
        key = env or getpass.getpass("访问令牌 > ").strip()
        info = Client(url, key).call("tokens/current")
        store(PROFILE, json.dumps({"url": url, "token": None if env else key}))
        return info if a.json else account_output(info, url, True)
    if not PROFILE.exists():
        raise Failure("尚未登录，请先运行 login 服务地址")
    profile = json.loads(PROFILE.read_text(encoding="utf8"))
    api = Client(profile["url"], env or profile["token"])
    # 只在用户查询当前项目或明确对比候选项目时请求描述。
    target = None
    if a.command == "status":
        target = a.project
        if not target and (path := repository_binding()) and path.exists():
            try:
                target = ident(binding_target(path)["project_id"])
            except (KeyError, ValueError, TypeError, OSError, AttributeError):
                # 后续绑定校验负责报告损坏的配置，不能转为请求全部描述。
                pass
    info = api.call(
        "tokens/current",
        description_project=target,
        include_descriptions="true" if getattr(a, "descriptions", False) else None,
    )
    projects = info["projects"]
    if a.command == "whoami":
        return info if a.json else account_output(info, api.url, False)
    if a.command == "status" and not a.json:
        return status_output(info, api, a.project)
    if a.command == "workspace":
        if a.action == "list":
            return info["workspaces"]
        return api.call(
            "workspaces", "POST", {"name": single_line(a.name, "工作空间名称", 64)}
        )
    if a.command == "project" and a.action == "create":
        return api.call(
            f"workspaces/{a.workspace}/projects",
            "POST",
            {"name": single_line(a.name, "项目名称", 64)},
        )
    if a.command == "project" and a.action == "list":
        return projects
    if a.command in ("init", "project"):
        path = binding()
        first_binding = not path.exists()
        p = choose(projects, a.project, not a.json and sys.stdin.isatty())
        store(
            path,
            f'[project]\nworkspace_id = "{ident(p["workspace_id"])}"\nproject_id = "{ident(p["id"])}"\n',
        )
        return {**p, "git_status": binding_git_status(path, first_binding)}
    path = repository_binding()
    # 损坏的文件或失效的链接仍是已有绑定，不能静默改用其他项目。
    has_binding = path is not None and (path.exists() or path.is_symlink())
    p = choose(projects, a.project, False) if a.project else None
    if p is None and has_binding:
        p = bound_project(path, projects)
    if a.command == "status":
        return {
            "authenticated": True,
            "skill_version": skill_version(),
            "server_version": server_version(api),
            "repository": path is not None,
            "has_binding": has_binding,
            "available_project_count": len(projects),
            "url": api.url,
            "username": info["username"],
            "project": p,
            "scopes": info["scopes"],
            "expires_at": info["expires_at"],
        }
    # 明确请求跨项目列表时不附加项目头，也不要求临时选择一个项目。
    if a.command == "annotation" and a.action == "list" and a.all_projects:
        if a.project:
            raise Failure("--all-projects 和 --project 不能同时使用")
        return annotation(api, a, info["scopes"])
    if p is None:
        raise Failure(project_hint(projects), "PROJECT_REQUIRED")
    pid = ident(p["id"])
    api.headers["X-KnowTrace-Project"] = pid
    api.headers["X-KnowTrace-Workspace"] = ident(p["workspace_id"])
    base = "projects/" + pid + "/"
    if a.command == "doc" and a.action in ("images", "image"):
        return article_images(api, a, info["scopes"])
    if a.command == "room":
        return room_command(api, a, base)
    if a.command == "context":
        return project_context(api, a, base, info["scopes"])
    if a.command == "annotation":
        return annotation(api, a, info["scopes"])
    if a.command == "search":
        return search_knowledge(api, a, pid)
    if a.command == "tags":
        return api.call(base + "tags")
    return {"doc": document, "memo": memo, "folder": folders, "attachment": attachment}[
        a.command
    ](api, a, base)


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Failure(message, "INVALID_ARGUMENTS")


def parse():
    common = Parser(add_help=False, allow_abbrev=False)
    common.add_argument("--project")
    common.add_argument("--json", action="store_true")
    flags, rest = common.parse_known_args()
    # 仅识别顶层查询，保留记忆和批注子命令的 --version 并发校验参数。
    if rest == ["--version"]:
        return argparse.Namespace(command="version", json=flags.json)
    root = Parser(
        description="KnowTrace Skill · 使用 --version 离线查看本地版本，支持全局参数 --project ID 和 --json",
        epilog="登录后用 project list 查看项目，使用 --project 项目ID 指定项目。仅需绑定 Git 仓库时运行 init。智能体调用请添加 --json。",
    )
    commands = root.add_subparsers(dest="command", required=True)
    context_parser(commands)
    room_parser(commands)
    login = commands.add_parser("login", help="登录服务并保存登录信息")
    login.add_argument("url", metavar="服务地址")
    login.add_argument(
        "--allow-http", action="store_true", help="允许通过局域网 HTTP 连接"
    )
    for command, help_text in {
        "logout": "退出登录",
        "whoami": "查看账号及权限",
        "init": "绑定当前仓库",
        "status": "查看登录与绑定状态",
        "tags": "列出标签",
    }.items():
        commands.add_parser(command, help=help_text)
    search = commands.add_parser("search", help="检索当前项目")
    search.add_argument("query")
    search.add_argument(
        "--scope",
        choices=["auto", "current", "related", "public", "workspace"],
        default="auto",
        help="默认检索当前项目及已配置的直接来源",
    )
    search.add_argument(
        "--kind", choices=["document", "memo", "revision", "attachment"]
    )
    search.add_argument("--offset", type=int, default=0)
    search.add_argument("--tag")
    search.add_argument(
        "--status",
        choices=[*DOCUMENT_STATUSES, "all"],
        help="默认只查有效文章，保留备忘和附件。指定状态只查该状态的文章，all 取消状态限制。",
    )
    labels = {
        "annotation": "个人批注",
        "workspace": "工作空间",
        "project": "项目",
        "doc": "文章",
        "folder": "目录",
        "memo": "备忘",
        "attachment": "附件",
    }
    for group, actions in {
        "workspace": "list create",
        "project": "list use create",
        "doc": "list get create update delete history revision backlinks link images image",
        "folder": "list tree create rename move delete",
        "memo": "list get create update archive unarchive convert delete",
        "annotation": "list get create update resolve reopen delete",
        "attachment": "list upload link",
    }.items():
        sub = commands.add_parser(group, help="管理" + labels[group]).add_subparsers(
            dest="action", required=True
        )
        for action in actions.split():
            parser = sub.add_parser(action)
            if group == "project" and action == "list":
                parser.add_argument(
                    "--descriptions",
                    action="store_true",
                    help="附带已授权项目及所属工作空间的描述",
                )
            if group == "doc" and action in ("get", "link"):
                parser.add_argument(
                    "--shared",
                    action="store_true",
                    help="经绑定项目核对共享关系后读取原文",
                )
            if action not in ("list", "use", "tree", "create", "upload"):
                parser.add_argument("id", type=ident)
            if group == "memo" and action == "list":
                parser.add_argument(
                    "--status", choices=["inbox", "archived", "all"], default="inbox"
                )
            if group == "annotation":
                if action == "list":
                    parser.add_argument("--status", choices=["pending", "resolved"])
                    parser.add_argument("--document", type=ident)
                    parser.add_argument("--query")
                    parser.add_argument(
                        "--sort", choices=["created", "updated"], default="updated"
                    )
                    parser.add_argument("--page", type=int, default=1)
                    parser.add_argument("--all-projects", action="store_true")
                elif action == "create":
                    parser.add_argument("--document", type=ident, required=True)
                    parser.add_argument("--revision", type=ident, required=True)
                    parser.add_argument("--quote")
                    parser.add_argument("--start", type=int)
                elif action != "get":
                    parser.add_argument("--version", type=int, required=True)
                if action in ("create", "update"):
                    parser.add_argument("--file", required=True)
                if action not in ("list", "get"):
                    parser.add_argument("--operation-id", type=ident)
            if group in ("workspace", "project") and action == "create":
                parser.add_argument("--name", required=True)
                if group == "project":
                    parser.add_argument("--workspace", type=ident, required=True)
            if group in ("doc", "memo") and action in ("create", "update"):
                parser.add_argument("--title", required=action == "create")
                parser.add_argument(
                    "--file",
                    required=action == "create",
                    help="UTF-8 文件路径，- 表示标准输入",
                )
                if group == "doc":
                    parser.add_argument("--summary", dest="change_summary")
                    parser.add_argument("--product-version")
                    parser.add_argument("--effective-at")
                    parser.add_argument("--folder", help="目录 ID 或 root")
                    parser.add_argument("--tags", nargs="*")
                    parser.add_argument(
                        "--status",
                        choices=list(DOCUMENT_STATUSES),
                    )
            if group == "doc":
                if action in ("update", "delete"):
                    parser.add_argument("--base", type=ident, required=True)
                if action == "revision":
                    parser.add_argument("revision", type=ident)
                if action in ("link", "images", "image"):
                    parser.add_argument("--revision", type=ident)
                if action == "image":
                    parser.add_argument(
                        "--position",
                        type=int,
                        required=True,
                        help="正文图片序号，从 1 开始",
                    )
                    parser.add_argument(
                        "--output", type=Path, help="新文件路径，省略时生成临时文件"
                    )
                    quality = parser.add_mutually_exclusive_group()
                    quality.add_argument(
                        "--preview",
                        type=int,
                        choices=(640, 1080),
                        help="预览宽度，默认 640",
                    )
                    quality.add_argument(
                        "--original", action="store_true", help="获取原图"
                    )
            if group == "folder":
                if action in ("create", "rename"):
                    parser.add_argument("--name", required=True)
                if action in ("create", "move"):
                    parser.add_argument(
                        "--parent", required=action == "move", default="root"
                    )
            if action == "convert":
                for name in ("--base", "--document", "--folder"):
                    parser.add_argument(name, type=ident)
            if action == "upload":
                parser.add_argument("file", type=Path)
    return root.parse_args(rest, namespace=flags)


if __name__ == "__main__":
    try:
        args = parse()
        result = run(args)
        print(
            json.dumps(result, ensure_ascii=False)
            if args.json
            else human_output(args, result)
        )
    except KeyboardInterrupt:
        print("\n已取消。", file=sys.stderr)
        sys.exit(130)
    except (
        Failure,
        OSError,
        http.client.HTTPException,
        ValueError,
        KeyError,
        TypeError,
        EOFError,
    ) as exc:
        message = (
            str(exc)
            if isinstance(exc, (Failure, OSError))
            else "请检查地址、参数或本地配置"
        )
        error = {"code": getattr(exc, "code", "REQUEST_FAILED"), "message": message}
        print(
            json.dumps(error, ensure_ascii=False) if "--json" in sys.argv else message,
            file=sys.stderr,
        )
        sys.exit(1)
