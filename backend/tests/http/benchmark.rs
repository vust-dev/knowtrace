use super::*;
use std::time::Instant;

#[test]
#[ignore = "manual latency benchmark"]
fn latency() {
    let (_s, c, _, p) = owner();
    let content = "项目知识管理系统测试".repeat(100);
    let mut d = V::Null;
    for i in 0..100 {
        d = c.doc(
            &p,
            json!({"title":format!("登录规则 {i}"),"content":content}),
        );
    }
    let url = path(&d);
    let mut samples: [Vec<Duration>; 4] = Default::default();
    for i in 0..100 {
        let t = Instant::now();
        c.get(&url);
        samples[0].push(t.elapsed());
        let t = Instant::now();
        d=c.patch(&url,json!({"title":d["title"],"content":format!("{content}{i}"),"base_revision_id":revision(&d)}));
        samples[1].push(t.elapsed());
        let t = Instant::now();
        c.get("search?q=登录规则");
        samples[2].push(t.elapsed());
        let t = Instant::now();
        c.get("search?q=登录%20知识%20管理");
        samples[3].push(t.elapsed());
    }
    for (name, mut s) in ["read", "write", "search", "short_terms"]
        .into_iter()
        .zip(samples)
    {
        s.sort();
        println!("{name} P95 {:.2} ms", s[94].as_secs_f64() * 1000.);
    }
}
