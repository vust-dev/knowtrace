import { CopyOutlined } from "@ant-design/icons";
import { Button, Collapse, Tabs, message } from "antd";
import { useSearchParams } from "react-router";
import { copyReference } from "../clipboard";
import { Tokens } from "./Tokens";
import "./AiAccess.css";

const examples = [
  ["查阅知识", "查一下项目为什么选择 SQLite，列出决策依据并附上原文链接。"],
  ["追溯版本", "对比接口规范最近两个修订，列出影响移动端的变化。"],
  ["整理文档", "把刚才确认的方案整理成文章，先给我看草稿，确认后再保存。"],
  ["记录备忘", "将离线重试的想法记为工作备忘，保留待确认的问题。"],
  ["个人批注", "整理我在当前项目中尚未处理的个人批注，按主题归类。"],
];

const memory = [
  ["建立上下文", "读取当前项目的共享记忆，列出关键约束和来源。"],
  ["检查变化", "项目记忆最近有哪些更新或撤回？说明对当前任务的影响。"],
  ["重新读取", "刷新项目记忆，用最新内容替换本次会话的旧记忆。"],
  [
    "加入记忆",
    "将《接口约定》按需加入项目记忆，摘要写明修改接口前需要核对兼容性。",
  ],
  ["撤回记忆", "将《接口约定》移出项目记忆，保留原文章。"],
];

const collaboration = [
  [
    "01　移动端提问",
    "在联调记录中查重，记录刚才的接口问题、复现步骤和脱敏响应，交给服务端处理。",
  ],
  [
    "02　服务端查看",
    "检查移动端有没有待处理的联调问题，列出证据和建议，先不要修改文章。",
  ],
  [
    "03　服务端回复",
    "在原文章追加解决方案、可测版本和复测步骤，移到「待移动端处理」。",
  ],
  ["04　移动端查看", "查看服务端对这个问题的最新回复，整理需要复测的内容。"],
  [
    "05　移动端复测",
    "将刚才的复测结果追加到原文章，通过的移到「已解决」，其余移回「待服务端处理」。",
  ],
];

const faq = [
  [
    "使用 Skill 必须绑定 Git 仓库吗？",
    "无需绑定。告诉智能体工作空间和项目名即可。说「仅这次查另一个项目」可临时查询，说「接下来使用另一个项目」可切换当前对话的项目。两种操作都不会改写仓库绑定。",
  ],
  [
    "登录失败怎么办？",
    "核对服务地址、网络和证书，确认令牌未过期或撤销。地址只包含协议、主机和端口。请在自己的终端输入令牌，切勿发给智能体。",
  ],
  [
    "局域网可以使用 HTTP 登录吗？",
    "HTTP 会明文传输令牌，建议使用 HTTPS。如确需通过局域网 HTTP 登录，请确认风险后在登录命令末尾添加 --allow-http。",
  ],
  [
    "看不到项目或绑定已失效？",
    "请智能体列出已授权项目，核对账号和空间。项目转移后先确认目标空间和令牌授权，再请智能体重新绑定原项目。",
  ],
  [
    "新增项目需要重新创建令牌吗？",
    "可以编辑现有令牌，追加指定项目。选择工作空间动态授权后，令牌也能访问该空间将来新增的项目。创建项目需要单独授权，且仅限空间所有者。",
  ],
  [
    "为什么可以查阅，却不能写入？",
    "同时检查账号角色和令牌操作权限。记录联调问题通常需要创建、更新文章，创建目录另需管理目录权限。查询个人批注和管理备忘也需单独授权。",
  ],
  [
    "为什么项目记忆是空的？",
    "请确认当前选择的项目，并让空间所有者在工作台精选文章。未加入记忆的文章仍可按权限检索。",
  ],
  [
    "智能体能看到哪些内容？",
    "默认上下文仅包含精选记忆。持有令牌的工具仍可按授权检索其他资料。请按需授权，避免将凭证或敏感内容写入共享文章。若令牌泄露，请立即撤销。",
  ],
  [
    "需要额外部署 MCP 服务吗？",
    "无需部署。智能体需要能够加载 SKILL.md、运行本地 Python 脚本并访问 KnowTrace 服务。",
  ],
];

/** 只复制公开命令与对话示例，局域网环境也允许手动选择文本。 */
function CopyLine({ label, text }: { label: string; text: string }) {
  return (
    <div className="ai-copy" data-ui="copy-example">
      <span>{text}</span>
      <Button
        type="text"
        size="small"
        aria-label={"复制" + label}
        title="复制"
        icon={<CopyOutlined />}
        onClick={async () => {
          if (await copyReference(text)) message.success("已复制");
          else message.info("请选择文字并手动复制");
        }}
      />
    </div>
  );
}

/** 对话按使用场景排列，复制后由用户在自己的智能体中执行。 */
function Prompts({ items }: { items: string[][] }) {
  return (
    <div data-ui="ai-prompts">
      {items.map(([label, text]) => (
        <div key={label} className="ai-prompt">
          <strong>{label}</strong>
          <CopyLine label={label} text={text} />
        </div>
      ))}
    </div>
  );
}

/** 登录示例使用固定域名，避免在截图和剪贴板中暴露实例地址。 */
function QuickStart({ openTokens }: { openTokens: () => void }) {
  return (
    <div className="ai-guide" data-ui="ai-start">
      <section>
        <h2>接入 KnowTrace Skill</h2>
        <p>让智能体查阅项目资料、记住关键决策，并在不同设备间接续工作。</p>
        <ol>
          <li>
            <strong>安装 Skill</strong>
            <p>
              准备 Python 3.11 或更高版本。将完整的 knowtrace
              目录放入智能体的技能目录，保留 SKILL.md 和 scripts/knowtrace.py
              的相对位置，重新加载技能。
            </p>
          </li>
          <li>
            <strong>授权目标项目</strong>
            <p>
              在「访问令牌」中创建令牌，选择项目。首次体验只需勾选「读取项目内容」。令牌只显示一次，请妥善保存。
            </p>
            <Button type="primary" onClick={openTokens}>
              前往访问令牌
            </Button>
          </li>
          <li>
            <strong>在终端登录</strong>
            <p>
              请将示例地址替换为实际的 KnowTrace 服务地址，在 Skill 的 scripts
              目录运行命令，按提示输入令牌。请勿将令牌发送到对话中。
            </p>
            <div data-slot="login-command">
              <CopyLine
                label="登录命令"
                text="python3 knowtrace.py login https://knowtrace.example.com"
              />
            </div>
          </li>
          <li data-slot="chat-project">
            <strong>在对话中选择项目</strong>
            <p>
              在对话中选择项目无需
              Git。选定项目后可以继续追问。只有一个可访问项目时，智能体可直接使用。
            </p>
            <CopyLine
              label="对话示例"
              text="使用 KnowTrace Skill 查看我能访问的项目。如果有多个项目，先让我选择。列出该项目最近更新的文章并附上链接。"
            />
          </li>
          <li data-slot="optional-binding">
            <strong>绑定 Git 仓库（可选）</strong>
            <p>需要长期使用同一项目时，在目标仓库中发送下面的请求。</p>
            <CopyLine
              label="绑定请求"
              text="使用 KnowTrace Skill 列出我能访问的项目，等我选择后绑定当前仓库，并核对账号、项目和权限。"
            />
          </li>
        </ol>
      </section>
      <section>
        <h2>试着这样问</h2>
        <p>复制到智能体对话中，按项目实际情况替换示例内容。</p>
        <Prompts items={examples} />
      </section>
    </div>
  );
}

/** 用独立的查询参数定位指南和令牌页，支持刷新与浏览器返回。 */
export function AiAccess() {
  const [params, setParams] = useSearchParams();
  const items = [
    {
      key: "start",
      label: "快速开始",
      children: <QuickStart openTokens={() => setParams({ tab: "tokens" })} />,
    },
    { key: "tokens", label: "访问令牌", children: <Tokens /> },
    {
      key: "memory",
      label: "项目记忆",
      children: (
        <div className="ai-guide" data-ui="ai-memory">
          <section>
            <h2>让新会话了解项目</h2>
            <p>
              空间所有者可在工作台「项目记忆」中添加文章，或在阅读页选择「加入项目记忆」。新项目从空清单开始，个人草稿和批注不会自动加入。
            </p>
            <h3>始终读取</h3>
            <p>每次读取上下文都提供全文，适合简短且必须遵守的项目约定。</p>
            <h3>按需读取</h3>
            <p>
              默认只提供摘要和链接。写清何时需要查阅，智能体可再按任务读取原文。
            </p>
            <h3>更新与撤回</h3>
            <p>
              在「上下文预览」核对结果。M 号表示项目记忆版本，R
              号表示文章修订。已有会话需要主动刷新才能获得最新内容。
            </p>
            <p>
              读取只需项目阅读权限。让智能体管理记忆还需要空间所有者身份和「管理项目记忆」权限。
            </p>
          </section>
          <section>
            <h2>常用对话</h2>
            <Prompts items={memory} />
          </section>
        </div>
      ),
    },
    {
      key: "collaboration",
      label: "跨端协作",
      children: (
        <div className="ai-guide" data-ui="ai-collaboration">
          <section>
            <h2>在协作室即时联调</h2>
            <p>
              在主项目创建协作室，为各端令牌授权该项目和「查看协作室」「协作室发言」。创建、归档和取消归档另需管理权限。附属仓库可临时指定主项目，保留本地绑定。
            </p>
            <CopyLine
              label="协作室示例"
              text="只在本轮联调中使用主项目，以 SDK 身份加入「接口联调」协作室，职责是核对契约。查看未读消息，最多等待 5 分钟，不修改仓库绑定。"
            />
            <p>
              等待结束后可再次检查未读。消息不会自动唤醒已停止的智能体。确认结论后可选取消息整理成文章。
            </p>
            <h2>用一篇文章跟进一个问题</h2>
            <p>
              以移动端与服务端联调为例。两端各自安装 Skill、登录同一个 KnowTrace
              实例，在各自的对话中选择同一个知识库项目。也可分别绑定仓库。无需共享令牌或对话记录。
            </p>
            <h3>约定下一步由谁处理</h3>
            <p>
              在「联调记录」下建立「待服务端处理」「待移动端处理」和「已解决」三个目录。把这套规则写成文章，加入项目记忆，方便两端遵循。
            </p>
            <h3>保留问题的来龙去脉</h3>
            <p>
              在原文追加回复和复测结果，保留最初的复现证据。写入记录不会自动唤醒另一端，请在对应设备主动发起每一轮查询。
            </p>
          </section>
          <section>
            <h2>一次完整的联调</h2>
            <Prompts items={collaboration} />
          </section>
        </div>
      ),
    },
    {
      key: "faq",
      label: "常见问题",
      children: (
        <Collapse
          ghost
          items={faq.map(([label, children]) => ({
            key: label,
            label,
            children,
          }))}
        />
      ),
    },
  ];
  const activeKey =
    items.find((item) => item.key === params.get("tab"))?.key ?? "start";
  return (
    <div data-page="ai-access">
      <Tabs
        activeKey={activeKey}
        onChange={(tab) => setParams(tab === "start" ? {} : { tab })}
        items={items}
      />
    </div>
  );
}
