//! 将用户输入拆成字面关键词，供全文索引、短词过滤和结果摘要共用。
use regex::Regex;
use std::{collections::HashMap, sync::LazyLock};

/// 双引号内保留空白，未闭合的引号按普通标点搜索。与网页的 searchTerms 对齐。
pub(super) fn terms(query: &str) -> Vec<&str> {
    static TOKEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""([^"]*)"|(\S+)"#).unwrap());
    let mut terms: Vec<&str> = Vec::new();
    for token in TOKEN.captures_iter(query) {
        let term = token.get(1).or_else(|| token.get(2)).unwrap().as_str();
        if !term.trim().is_empty() && !terms.iter().any(|t| t.eq_ignore_ascii_case(term)) {
            terms.push(term);
        }
    }
    terms
}

/// FTS5 只接收转义后的字面短语，短于三个字符的词另做子串过滤。
pub(super) fn condition(terms: &[&str]) -> (String, Vec<String>) {
    let mut phrases = Vec::new();
    let mut short = Vec::new();
    for term in terms {
        if term.chars().count() >= 3 {
            phrases.push(format!("\"{}\"", term.replace('"', "\"\"")));
        } else {
            short.push(term.to_ascii_lowercase());
        }
    }
    (phrases.join(" AND "), short)
}

/// 长短词共用同一个匹配器，相同起点优先保留长短语。
pub(super) fn matcher(terms: &[&str]) -> Regex {
    let mut sorted = terms.to_vec();
    sorted.sort_by_key(|s| std::cmp::Reverse(s.len()));
    Regex::new(&format!(
        "(?i){}",
        sorted
            .into_iter()
            .map(regex::escape)
            .collect::<Vec<_>>()
            .join("|")
    ))
    .unwrap()
}

/// 在当前页内选取覆盖不同关键词最多的 120 字符窗口，全部关键词集中在 40 字内时提前结束。
pub(super) fn excerpt(text: &str, matcher: &Regex, count: usize) -> String {
    const WIDTH: usize = 120;
    let mut latest = HashMap::new();
    let mut best = (0, usize::MAX, 0);
    let mut offset = 0;
    let mut position = 0;
    for hit in matcher.find_iter(text) {
        position += text[offset..hit.start()].chars().count();
        offset = hit.start();
        let end = position + hit.as_str().chars().count();
        latest.insert(hit.as_str().to_lowercase(), position);
        latest.retain(|_, start| end - *start <= WIDTH || *start == position);
        let first = *latest.values().min().unwrap();
        let span = end - first;
        if latest.len() > best.0 || (latest.len() == best.0 && span < best.1) {
            best = (
                latest.len(),
                span,
                first.saturating_sub(35.min(WIDTH.saturating_sub(span))),
            );
        }
        if count == 1 || (best.0 == count && best.1 <= WIDTH / 3) {
            break;
        }
    }
    text.chars().skip(best.2).take(WIDTH).collect()
}
