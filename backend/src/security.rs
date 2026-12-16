use super::*;
use ipnet::IpNet;
use std::net::IpAddr;

#[derive(Clone, Default)]
pub struct TrustedProxies(Vec<IpNet>);

impl std::str::FromStr for TrustedProxies {
    type Err = anyhow::Error;
    fn from_str(raw: &str) -> Result<Self> {
        if raw.trim().is_empty() {
            return Ok(Self::default());
        }
        let mut networks = Vec::new();
        for value in raw.split(',').map(str::trim) {
            let net = value
                .parse::<IpNet>()
                .or_else(|_| value.parse::<IpAddr>().map(IpNet::from))
                .context("invalid trusted_proxies address or CIDR")?;
            anyhow::ensure!(
                net.prefix_len() > 0,
                "trusted_proxies cannot trust the entire internet"
            );
            networks.push(net);
        }
        Ok(Self(networks))
    }
}

impl TrustedProxies {
    pub fn client(&self, peer: IpAddr, headers: &HeaderMap) -> IpAddr {
        let peer = peer.to_canonical();
        let mut ip = peer;
        // Only peel off authenticated-by-network hops, from right to left.
        for value in headers.get_all("x-forwarded-for").iter().rev() {
            let Ok(value) = value.to_str() else {
                return peer;
            };
            for hop in value.rsplit(',') {
                if !self.0.iter().any(|net| net.contains(&ip)) {
                    return ip;
                }
                let Ok(next) = hop.trim().parse::<IpAddr>() else {
                    return peer;
                };
                ip = next.to_canonical();
            }
        }
        ip
    }
}

fn weak(password: &str, user: &str) -> bool {
    let normalized = password.trim().to_lowercase();
    let s = normalized.as_str();
    s == user.to_lowercase()
        || s.chars().all(|ch| s.starts_with(ch))
        || [
            "12345678901234567890",
            "01234567890123456789",
            "98765432109876543210",
            "abcdefghijklmnopqrstuvwxyz",
            "qwertyuiopasdfghjklzxcvbnm",
        ]
        .iter()
        .any(|sequence| sequence.contains(s))
        || matches!(
            s,
            "password"
                | "password1"
                | "password123"
                | "password1234"
                | "password123!"
                | "admin123"
                | "admin123456"
                | "administrator"
                | "qwerty123"
                | "qwerty123456"
                | "123456abcdef"
                | "123456789abc"
                | "abc123"
                | "iloveyou"
                | "letmein"
                | "welcome123"
                | "changeme"
                | "12345678"
                | "123123"
                | "123123123"
                | "000000"
                | "1q2w3e4r5t6y"
                | "passw0rd"
        )
}

pub async fn new_password(c: &mut Ctx, user: &str, password: &str) -> Result<String> {
    let policy = system::limits(c).await?;
    let min = policy["min_password_length"]
        .as_u64()
        .context("password policy")? as usize;
    check(
        password.chars().count() >= min,
        422,
        &format!("密码至少需要 {min} 个字符"),
    )?;
    check(
        policy["reject_weak_passwords"] != true || !weak(password, user),
        422,
        "密码过于常见或容易猜测，请换一个密码",
    )?;
    auth::hash(password).await
}

const WINDOW: i64 = 300_000;
const BLOCK: i64 = 900_000;

fn delay(count: i64, threshold: i64, last: i64) -> i64 {
    if count < threshold {
        return 0;
    }
    last + 1000 * (1_i64 << (count - threshold).min(5)).min(30)
}

// Called inside the sign-in write transaction. Return 429 instead of sleeping
// while holding SQLite's write lock.
pub async fn login(c: &mut Ctx, i: &Input) -> Result<V> {
    let user = i.body.s("username");
    let account = digest(user);
    let now = Utc::now().timestamp_millis();
    let since = now - WINDOW;
    exec!(
        c,
        "DELETE FROM login_failures WHERE failed_at<=? AND blocked_until<=?",
        since,
        now
    );
    let (source_count, blocked): (i64, i64) = sqlx::query_as(
        "SELECT count(*),coalesce(max(blocked_until),0) FROM login_failures WHERE source=?",
    )
    .bind(&i.ip)
    .fetch_one(&mut *c.tx)
    .await?;
    let (total, last, pair, pair_last): (i64, i64, i64, i64) = sqlx::query_as(
        "SELECT count(*),coalesce(max(failed_at),0),count(*) FILTER(WHERE source=?1),
         coalesce(max(failed_at) FILTER(WHERE source=?1),0) FROM login_failures WHERE account=?2 AND failed_at>?3")
        .bind(&i.ip)
        .bind(&account)
        .bind(since)
        .fetch_one(&mut *c.tx)
        .await?;
    let retry = blocked
        .max(delay(total, 6, last))
        .max(delay(pair, 3, pair_last))
        - now;
    if retry > 0 {
        let retry = (retry + 999) / 1000;
        return Err(Failure(429,json!({"code":"LOGIN_THROTTLED","message":format!("登录尝试过多，请在 {retry} 秒后重试"),"retry_after":retry})).into());
    }
    let row = optional!(
        c,
        "SELECT * FROM users WHERE username=? AND is_active AND deleted_at IS NULL",
        user
    )
    .unwrap_or_default();
    let password = i.body.s("password");
    // Spend comparable hashing work for unknown and disabled accounts.
    let ok = if row.is_null() {
        auth::hash(password).await?;
        false
    } else {
        auth::verify(password, row.s("password_hash")).await?
    };
    if !ok {
        let until = if source_count >= 9 {
            Utc::now().timestamp_millis() + BLOCK
        } else {
            0
        };
        exec!(
            c,
            "INSERT INTO login_failures(source,account,failed_at,blocked_until) VALUES(?,?,?,?)",
            &i.ip,
            &account,
            Utc::now().timestamp_millis(),
            until
        );
        c.audit("login_failed", &i.ip, "").await?;
        c.commit_failure = true;
        return Err(error(401, "用户名或密码错误"));
    }
    exec!(
        c,
        "DELETE FROM login_failures WHERE source=? AND account=?",
        &i.ip,
        account
    );
    Ok(row)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trust_only_known_proxy_hops() {
        let trusted: TrustedProxies = "10.1.2.3, 2001:db8::/64".parse().unwrap();
        let peer = "10.1.2.3".parse().unwrap();
        let mut headers = HeaderMap::new();
        headers.append("x-forwarded-for", "192.0.2.100, 192.0.2.2".parse().unwrap());
        headers.append("x-forwarded-for", "2001:db8::2".parse().unwrap());
        assert_eq!(trusted.client(peer, &headers).to_string(), "192.0.2.2");
        assert_eq!(TrustedProxies::default().client(peer, &headers), peer);
        headers.insert("x-forwarded-for", "192.0.2.100, bad".parse().unwrap());
        assert_eq!(trusted.client(peer, &headers), peer);
        for net in ["bad", "10.0.0.1/33", "0.0.0.0/0", "::/0"] {
            assert!(net.parse::<TrustedProxies>().is_err());
        }
    }

    #[test]
    fn progressive_delays_are_bounded() {
        for (n, wait) in [(2, 0), (3, 1), (4, 2), (5, 4), (8, 30), (500, 30)] {
            assert_eq!(delay(n, 3, 0), wait * 1000);
        }
    }
}
