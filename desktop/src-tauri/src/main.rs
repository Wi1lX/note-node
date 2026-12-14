#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

/// 数据目录优先级：
/// 1. 环境变量 NODENOTE_VAULT（手动指定）
/// 2. exe 同级的 NodeNotesData（便携模式，推荐）
/// 3. 兜底：%USERPROFILE%\Documents\NodeNotes（仅当上一步不可写）
///
/// 结构（v0.6 起）：一个画布一个目录
///   NodeNotesData/canvases/<id>/canvas.json
///   NodeNotesData/canvases/<id>/assets/*.png
fn vault_dir() -> Result<PathBuf, String> {
    if let Ok(custom) = std::env::var("NODENOTE_VAULT") {
        if !custom.trim().is_empty() {
            let d = PathBuf::from(custom);
            fs::create_dir_all(d.join("canvases")).map_err(|e| e.to_string())?;
            return Ok(d);
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(base) = exe.parent() {
            let d = base.join("NodeNotesData");
            if fs::create_dir_all(d.join("canvases")).is_ok() {
                return Ok(d);
            }
        }
    }

    let base = std::env::var("USERPROFILE").map_err(|e| e.to_string())?;
    let d = PathBuf::from(base).join("Documents").join("NodeNotes");
    fs::create_dir_all(d.join("canvases")).map_err(|e| e.to_string())?;
    Ok(d)
}

fn sanitize(name: &str) -> String {
    const BAD: &[char] = &['\\', '/', ':', '*', '?', '"', '<', '>', '|'];
    name.chars().map(|c| if BAD.contains(&c) { '_' } else { c }).collect()
}

/// 把画布名变成合法的目录名：
/// 替换非法字符、去掉控制字符和首尾空格/点、避开 Windows 保留名、限长。
fn safe_dir_name(name: &str) -> String {
    let mut s: String = sanitize(name.trim())
        .chars()
        .filter(|c| !c.is_control())
        .collect();
    while s.ends_with(' ') || s.ends_with('.') {
        s.pop();
    }
    if s.is_empty() {
        return "未命名".to_string();
    }
    const RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL",
        "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
        "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if RESERVED.contains(&s.to_uppercase().as_str()) {
        s = format!("_{}", s);
    }
    if s.chars().count() > 60 {
        s = s.chars().take(60).collect();
    }
    s
}

/// 在 canvases/ 下找一个没被占用的目录名：重名时加 " 2"、" 3"。
fn unique_dir_name(canvases: &Path, base: &str, exclude: Option<&str>) -> String {
    let mut cand = base.to_string();
    let mut i = 2;
    loop {
        let occupied = canvases.join(&cand).exists()
            && match exclude {
                Some(ex) => ex != cand,
                None => true,
            };
        if !occupied {
            return cand;
        }
        cand = format!("{} {}", base, i);
        i += 1;
    }
}

fn canvases_root() -> Result<PathBuf, String> {
    let root = vault_dir()?.join("canvases");
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    Ok(root)
}

fn rel_components(rel: &str) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    for part in rel.trim().replace('\\', "/").split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return Err("路径不能包含 ..".to_string());
        }
        if part.chars().any(|c| c.is_control() || c == ':') {
            return Err("路径包含非法字符".to_string());
        }
        out.push(part.to_string());
    }
    Ok(out)
}

fn assert_inside_root(root: &Path, path: &Path) -> Result<(), String> {
    let root_c = fs::canonicalize(root).map_err(|e| e.to_string())?;
    let mut probe = path.to_path_buf();
    while !probe.exists() {
        match probe.parent() {
            Some(p) if p != probe => probe = p.to_path_buf(),
            _ => return Err("路径不存在".to_string()),
        }
    }
    let probe_c = fs::canonicalize(&probe).map_err(|e| e.to_string())?;
    if !probe_c.starts_with(&root_c) {
        return Err("路径越出画布目录".to_string());
    }
    Ok(())
}

fn resolve_under_canvases(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let mut p = root.to_path_buf();
    for c in rel_components(rel)? {
        p.push(c);
    }
    assert_inside_root(root, &p)?;
    Ok(p)
}

fn entry_rel(root: &Path, p: &Path) -> String {
    p.strip_prefix(root)
        .unwrap_or(p)
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn entry_name(p: &Path) -> String {
    p.file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn clean_name(raw: &str) -> Result<String, String> {
    if raw.trim().is_empty() {
        return Err("名字不能为空".to_string());
    }
    let name = safe_dir_name(raw);
    if name.is_empty() {
        return Err("名字不能为空".to_string());
    }
    Ok(name)
}

fn read_canvas_value(path: &Path) -> Result<serde_json::Value, String> {
    let raw = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let raw = raw.trim_start_matches('\u{feff}');
    serde_json::from_str(raw).map_err(|e| e.to_string())
}

/// 重命名/移动画布时，如果根节点还是旧画布名，就跟着改。
/// 根节点被用户改成了别的文字、或正文在独立 md 里时，不动它，避免丢正文。
fn sync_root_card_name(v: &mut serde_json::Value, old_name: &str, new_name: &str) {
    let root_id = match v.get("rootId").cloned() {
        Some(r) if !r.is_null() => r,
        _ => return,
    };
    let cards = match v.get_mut("cards").and_then(|c| c.as_array_mut()) {
        Some(c) => c,
        None => return,
    };
    for c in cards {
        if c.get("id") != Some(&root_id) {
            continue;
        }
        if c.get("type").and_then(|t| t.as_str()) != Some("text") {
            return;
        }
        let has_file = c
            .get("file")
            .and_then(|f| f.as_str())
            .map(|f| !f.is_empty())
            .unwrap_or(false);
        if has_file {
            return;
        }
        if c.get("text").and_then(|t| t.as_str()) == Some(old_name) {
            c["text"] = serde_json::Value::String(new_name.to_string());
        }
        return;
    }
}

static TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

#[cfg(target_os = "windows")]
fn replace_file(tmp: &Path, dst: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(
            lp_existing_file_name: *const u16,
            lp_new_file_name: *const u16,
            dw_flags: u32,
        ) -> i32;
    }
    let wide = |p: &Path| -> Vec<u16> {
        p.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
    };
    let a = wide(tmp);
    let b = wide(dst);
    // MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH
    let ok = unsafe { MoveFileExW(a.as_ptr(), b.as_ptr(), 0x1 | 0x8) };
    if ok == 0 {
        Err(std::io::Error::last_os_error().to_string())
    } else {
        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
fn replace_file(tmp: &Path, dst: &Path) -> Result<(), String> {
    fs::rename(tmp, dst).map_err(|e| e.to_string())
}

/// 先写同目录临时文件，再原子替换目标文件，避免写到一半崩溃把 JSON/md 截断。
fn write_atomic(path: &Path, data: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("无效路径")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let tmp = parent.join(format!(".{}.{}.{}.{}.tmp", name, std::process::id(), nanos, seq));
    {
        let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        f.write_all(data).map_err(|e| e.to_string())?;
        let _ = f.sync_all();
    }
    if let Err(e) = replace_file(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e);
    }
    Ok(())
}

#[derive(serde::Serialize)]
struct TreeEntry {
    kind: String,
    name: String,
    path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    children: Option<Vec<TreeEntry>>,
}

fn scan_tree(root: &Path, dir: &Path, depth: usize) -> Result<Vec<TreeEntry>, String> {
    if depth > 64 {
        return Ok(Vec::new());
    }
    let mut dirs: Vec<PathBuf> = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let p = entry.map_err(|e| e.to_string())?.path();
        if p.is_dir() {
            dirs.push(p);
        }
    }
    dirs.sort_by(|a, b| {
        entry_name(a)
            .to_lowercase()
            .cmp(&entry_name(b).to_lowercase())
            .then_with(|| entry_name(a).cmp(&entry_name(b)))
    });
    let mut folders = Vec::new();
    let mut canvases = Vec::new();
    for p in dirs {
        let name = entry_name(&p);
        let path = entry_rel(root, &p);
        let cj = p.join("canvas.json");
        if cj.is_file() {
            let parsed = read_canvas_value(&cj).unwrap_or(serde_json::Value::Null);
            let id = parsed
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| name.clone());
            let updated = fs::metadata(&cj)
                .and_then(|m| m.modified())
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            canvases.push(TreeEntry {
                kind: "canvas".to_string(),
                name,
                path,
                id: Some(id),
                updated: Some(updated),
                children: None,
            });
        } else {
            let children = scan_tree(root, &p, depth + 1)?;
            folders.push(TreeEntry {
                kind: "folder".to_string(),
                name,
                path,
                id: None,
                updated: None,
                children: Some(children),
            });
        }
    }
    folders.extend(canvases);
    Ok(folders)
}

fn find_canvas_dir_by_id_in(root: &Path, dir: &Path, id: &str, depth: usize) -> Option<PathBuf> {
    if depth > 64 {
        return None;
    }
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(rd) = fs::read_dir(dir) {
        for e in rd.flatten() {
            let p = e.path();
            if p.is_dir() {
                dirs.push(p);
            }
        }
    }
    dirs.sort();
    for p in dirs {
        let cj = p.join("canvas.json");
        if cj.is_file() {
            let parsed = read_canvas_value(&cj).unwrap_or(serde_json::Value::Null);
            let stored = parsed
                .get("id")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty());
            if stored == Some(id) || (stored.is_none() && entry_name(&p) == id) {
                return Some(p);
            }
            continue;
        }
        if let Some(hit) = find_canvas_dir_by_id_in(root, &p, id, depth + 1) {
            return Some(hit);
        }
    }
    None
}

fn find_canvas_dir_by_id(id: &str) -> Result<Option<PathBuf>, String> {
    let root = canvases_root()?;
    Ok(find_canvas_dir_by_id_in(&root, &root, id, 0))
}

fn canvas_dir(id: &str) -> Result<PathBuf, String> {
    find_canvas_dir_by_id(id)?.ok_or_else(|| "画布不存在或已被移动".to_string())
}

fn assets_dir(id: &str) -> Result<PathBuf, String> {
    Ok(canvas_dir(id)?.join("png"))
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn copy_dir(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(src).map_err(|e| e.to_string())? {
        let p = entry.map_err(|e| e.to_string())?.path();
        let name = match p.file_name() {
            Some(n) => n.to_owned(),
            None => continue,
        };
        let target = dst.join(name);
        if p.is_dir() {
            copy_dir(&p, &target)?;
        } else {
            fs::copy(&p, &target).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// 侧边栏的一项。目录名（= id）和显示名分开：改名只改 JSON 里的 name。
#[derive(serde::Serialize)]
struct CanvasEntry {
    id: String,
    name: String,
    updated: u64,
}

#[tauri::command]
fn vault_path() -> Result<String, String> {
    Ok(vault_dir()?.to_string_lossy().to_string())
}

/// 把旧结构迁移成「一画布一目录」：
///   canvases/<id>.json  →  canvases/<id>/canvas.json
///   全局 assets/*.png   →  canvases/<id>/assets/*.png（按各自 JSON 里的引用分发）
/// 迁移前先把 canvases/ 和 assets/ 原样复制到 _backup_migrate_<时间戳>/。
/// 幂等：没有扁平 json 就直接返回 (0,0)。
/// 迁移结果：(搬走的画布数, 复制的图片数, 没找到的图片数)
fn migrate_inner() -> Result<(usize, usize, usize), String> {
    let root = vault_dir()?;
    let canvases = root.join("canvases");
    fs::create_dir_all(&canvases).map_err(|e| e.to_string())?;
    let global_assets = root.join("assets");

    let mut flats: Vec<PathBuf> = Vec::new();
    for entry in fs::read_dir(&canvases).map_err(|e| e.to_string())? {
        let p = entry.map_err(|e| e.to_string())?.path();
        if p.is_file() && p.extension().map(|x| x == "json").unwrap_or(false) {
            flats.push(p);
        }
    }
    if flats.is_empty() {
        return Ok((0, 0, 0));
    }

    let ts = now_secs();
    let backup = root.join(format!("_backup_migrate_{}", ts));
    copy_dir(&canvases, &backup.join("canvases"))?;
    if global_assets.exists() {
        copy_dir(&global_assets, &backup.join("assets"))?;
    }

    let mut moved = 0usize;
    for f in &flats {
        let id = match f.file_stem() {
            Some(s) => s.to_string_lossy().to_string(),
            None => continue,
        };
        let dir = canvases.join(&id);
        fs::create_dir_all(dir.join("png")).map_err(|e| e.to_string())?;
        fs::rename(f, dir.join("canvas.json")).map_err(|e| e.to_string())?;
        moved += 1;
    }

    // 全局图片按引用分发到各自的画布目录
    let mut copied = 0usize;
    let mut missing = 0usize;
    if global_assets.exists() {
        for entry in fs::read_dir(&canvases).map_err(|e| e.to_string())? {
            let dir = entry.map_err(|e| e.to_string())?.path();
            if !dir.is_dir() {
                continue;
            }
            let cj = dir.join("canvas.json");
            if !cj.exists() {
                continue;
            }
            let raw = fs::read_to_string(&cj).unwrap_or_default();
            let raw = raw.trim_start_matches('\u{feff}');
            let v: serde_json::Value = match serde_json::from_str(raw) {
                Ok(v) => v,
                Err(_) => continue,
            };
            let mut names: Vec<String> = Vec::new();
            if let Some(cards) = v.get("cards").and_then(|c| c.as_array()) {
                for c in cards {
                    if let Some(src) = c.get("src").and_then(|s| s.as_str()) {
                        if let Some(name) = src.strip_prefix("assets/") {
                            names.push(name.to_string());
                        }
                    }
                }
            }
            for name in names {
                let from = global_assets.join(&name);
                let to = dir.join("png").join(&name);
                if from.exists() && !to.exists() {
                    fs::copy(&from, &to).map_err(|e| e.to_string())?;
                    copied += 1;
                } else if !from.exists() {
                    missing += 1;
                }
            }
        }
        // 只有一张不缺，才把全局目录挪走；否则留在原地，宁可看起来乱也不丢图
        if missing == 0 {
            let old = root.join(format!("_old_assets_{}", ts));
            if !old.exists() {
                fs::rename(&global_assets, &old).map_err(|e| e.to_string())?;
            }
        }
    }

    Ok((moved, copied, missing))
}

#[tauri::command]
fn migrate_storage() -> Result<String, String> {
    let (moved, copied, missing) = migrate_inner()?;
    if moved == 0 {
        return Ok(String::new());
    }
    let mut msg = format!("已迁移 {} 个画布、{} 张图片", moved, copied);
    if missing > 0 {
        msg.push_str(&format!("（{} 张图片没找到，全局 assets 先保留）", missing));
    }
    Ok(msg)
}

fn flatten_tree(entries: &[TreeEntry], out: &mut Vec<CanvasEntry>) {
    for e in entries {
        if e.kind == "canvas" {
            out.push(CanvasEntry {
                id: e.id.clone().unwrap_or_default(),
                name: e.name.clone(),
                updated: e.updated.unwrap_or(0),
            });
        } else if let Some(children) = &e.children {
            flatten_tree(children, out);
        }
    }
}

#[tauri::command]
fn canvases_path() -> Result<String, String> {
    Ok(canvases_root()?.to_string_lossy().to_string())
}

#[tauri::command]
fn list_tree() -> Result<Vec<TreeEntry>, String> {
    let _ = migrate_inner();
    let root = canvases_root()?;
    scan_tree(&root, &root, 0)
}

#[tauri::command]
fn list_canvases() -> Result<Vec<CanvasEntry>, String> {
    let _ = migrate_inner();
    let root = canvases_root()?;
    let tree = scan_tree(&root, &root, 0)?;
    let mut out = Vec::new();
    flatten_tree(&tree, &mut out);
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(out)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SearchHit {
    canvas_id: String,
    canvas_name: String,
    canvas_path: String,
    card_id: serde_json::Value,
    kind: String,
    title: String,
    text: String,
}

fn collect_canvas_paths(entries: &[TreeEntry], out: &mut Vec<(String, String, String)>) {
    for e in entries {
        if e.kind == "canvas" {
            out.push((
                e.id.clone().unwrap_or_default(),
                e.name.clone(),
                e.path.clone(),
            ));
        } else if let Some(children) = &e.children {
            collect_canvas_paths(children, out);
        }
    }
}

fn search_title(text: &str) -> String {
    let line = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
    let hashes = line.chars().take_while(|&c| c == '#').count();
    if hashes > 0 && hashes <= 6 {
        let rest: String = line.chars().skip(hashes).collect();
        if !rest.is_empty()
            && rest
                .chars()
                .next()
                .map(|c| c.is_whitespace())
                .unwrap_or(false)
        {
            return rest.trim().to_string();
        }
    }
    line.to_string()
}

fn read_card_body(dir: &Path, card: &serde_json::Value) -> String {
    let inline = card.get("text").and_then(|v| v.as_str()).unwrap_or("");
    let file = card.get("file").and_then(|v| v.as_str()).unwrap_or("");
    if file.is_empty() {
        return inline.to_string();
    }
    let rel = file.replace('\\', "/");
    let name = if let Some(rest) = rel.strip_prefix("md/") {
        Some(rest)
    } else if let Some(rest) = rel.strip_prefix("nodes/") {
        Some(rest)
    } else {
        None
    };
    if let Some(rest) = name {
        if let Some(file_name) = Path::new(rest).file_name() {
            let p = dir.join("md").join(file_name);
            if let Ok(s) = fs::read_to_string(&p) {
                return s;
            }
            let old = dir.join("nodes").join(file_name);
            if let Ok(s) = fs::read_to_string(old) {
                return s;
            }
        }
    }
    inline.to_string()
}

/// 全库搜索：递归扫描 canvases/ 下所有画布的节点标题与正文（长文档读 md/ 文件）。
#[tauri::command]
fn search_canvases(query: String) -> Result<Vec<SearchHit>, String> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let _ = migrate_inner();
    let root = canvases_root()?;
    let tree = scan_tree(&root, &root, 0)?;
    let mut canvases = Vec::new();
    collect_canvas_paths(&tree, &mut canvases);
    let mut out = Vec::new();
    for (entry_id, entry_name, entry_path) in canvases {
        let dir = match resolve_under_canvases(&root, &entry_path) {
            Ok(d) => d,
            Err(_) => continue,
        };
        let v = match read_canvas_value(&dir.join("canvas.json")) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let canvas_id = v
            .get("id")
            .and_then(|x| x.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| entry_id.clone());
        let cards = match v.get("cards").and_then(|c| c.as_array()) {
            Some(c) => c,
            None => continue,
        };
        for c in cards {
            let kind = c.get("type").and_then(|x| x.as_str()).unwrap_or("text");
            let is_image = kind == "image";
            let card_id = c.get("id").cloned().unwrap_or(serde_json::Value::Null);
            let title;
            let body;
            if is_image {
                let raw = c
                    .get("title")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                body = raw.clone();
                title = if raw.is_empty() {
                    "图片".to_string()
                } else {
                    raw.clone()
                };
            } else {
                let full = read_card_body(&dir, c);
                let raw_title = search_title(&full);
                title = if raw_title.is_empty() {
                    "未命名".to_string()
                } else {
                    raw_title
                };
                body = full;
            }
            let tl = title.to_lowercase();
            let bl = body.to_lowercase();
            if !tl.contains(&q) && !bl.contains(&q) {
                continue;
            }
            out.push(SearchHit {
                canvas_id: canvas_id.clone(),
                canvas_name: entry_name.clone(),
                canvas_path: entry_path.clone(),
                card_id,
                kind: kind.to_string(),
                title,
                text: body,
            });
        }
    }
    Ok(out)
}

#[tauri::command]
fn load_canvas(id: String) -> Result<String, String> {
    if let Some(dir) = find_canvas_dir_by_id(&id)? {
        return fs::read_to_string(dir.join("canvas.json")).map_err(|e| e.to_string());
    }
    // 兼容还没迁移的扁平文件
    let legacy = canvases_root()?.join(format!("{}.json", sanitize(&id)));
    fs::read_to_string(legacy).map_err(|_| "画布不存在或已被移动".to_string())
}

#[tauri::command]
fn save_canvas(id: String, json: String) -> Result<(), String> {
    let dir = canvas_dir(&id)?;
    fs::create_dir_all(dir.join("png")).map_err(|e| e.to_string())?;
    write_atomic(&dir.join("canvas.json"), json.as_bytes())
}

#[tauri::command]
fn delete_canvas(id: String) -> Result<(), String> {
    if let Some(dir) = find_canvas_dir_by_id(&id)? {
        return fs::remove_dir_all(dir).map_err(|e| e.to_string());
    }
    let legacy = canvases_root()?.join(format!("{}.json", sanitize(&id)));
    if legacy.exists() {
        fs::remove_file(legacy).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn ensure_parent_folder(root: &Path, parent: &str) -> Result<PathBuf, String> {
    let p = resolve_under_canvases(root, parent)?;
    if !p.is_dir() {
        return Err("父文件夹不存在".to_string());
    }
    if p.join("canvas.json").is_file() {
        return Err("不能在画布内部创建或移动".to_string());
    }
    Ok(p)
}

#[tauri::command]
fn create_folder(parent: String, name: String) -> Result<serde_json::Value, String> {
    let root = canvases_root()?;
    let parent_path = ensure_parent_folder(&root, &parent)?;
    let base = clean_name(&name)?;
    let final_name = unique_dir_name(&parent_path, &base, None);
    let target = parent_path.join(&final_name);
    fs::create_dir(&target).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "kind": "folder",
        "name": final_name,
        "path": entry_rel(&root, &target)
    }))
}

#[tauri::command]
fn create_canvas_dir(id: String, name: String, parent: String) -> Result<serde_json::Value, String> {
    let root = canvases_root()?;
    let parent_path = ensure_parent_folder(&root, &parent)?;
    if id.trim().is_empty() || id.chars().any(|c| c.is_control()) {
        return Err("非法的画布 id".to_string());
    }
    let base = clean_name(&name)?;
    let final_name = unique_dir_name(&parent_path, &base, None);
    let target = parent_path.join(&final_name);
    fs::create_dir(&target).map_err(|e| e.to_string())?;
    let skeleton = serde_json::json!({
        "version": 1,
        "id": id,
        "name": final_name,
        "rootId": null,
        "view": { "x": 0.0, "y": 0.0, "k": 1.0 },
        "cards": [],
        "links": [],
        "groups": []
    });
    let data = serde_json::to_string(&skeleton).map_err(|e| e.to_string())?;
    if let Err(e) = write_atomic(&target.join("canvas.json"), data.as_bytes()) {
        let _ = fs::remove_dir_all(&target);
        return Err(e);
    }
    Ok(serde_json::json!({
        "kind": "canvas",
        "id": id,
        "name": final_name,
        "path": entry_rel(&root, &target)
    }))
}

fn rename_dir_robust(src: &Path, target: &Path) -> Result<(), String> {
    if src == target {
        return Ok(());
    }
    match fs::rename(src, target) {
        Ok(()) => Ok(()),
        Err(first) => {
            // Windows 上仅改大小写时，先改到临时名再改到目标名。
            let parent = src.parent().ok_or_else(|| first.to_string())?;
            let tmp = parent.join(format!(
                ".rename-{}-{}.tmp",
                std::process::id(),
                now_secs()
            ));
            fs::rename(src, &tmp).map_err(|e| e.to_string())?;
            if let Err(e) = fs::rename(&tmp, target) {
                let _ = fs::rename(&tmp, src);
                return Err(e.to_string());
            }
            let _ = first;
            Ok(())
        }
    }
}

#[tauri::command]
fn rename_entry(path: String, name: String) -> Result<serde_json::Value, String> {
    let root = canvases_root()?;
    let src = resolve_under_canvases(&root, &path)?;
    if !src.is_dir() {
        return Err("目标不存在".to_string());
    }
    if src == root {
        return Err("不能重命名根目录".to_string());
    }
    let parent = src.parent().ok_or("无法获取父目录")?.to_path_buf();
    let current_name = entry_name(&src);
    let base = clean_name(&name)?;
    let is_canvas = src.join("canvas.json").is_file();
    let mut canvas_value = if is_canvas {
        Some(read_canvas_value(&src.join("canvas.json"))?)
    } else {
        None
    };
    let final_name = if base.to_lowercase() == current_name.to_lowercase() {
        base
    } else {
        unique_dir_name(&parent, &base, Some(&current_name))
    };
    let target = parent.join(&final_name);
    rename_dir_robust(&src, &target)?;
    if let Some(v) = canvas_value.as_mut() {
        let old_name = v
            .get("name")
            .and_then(|x| x.as_str())
            .unwrap_or(&current_name)
            .to_string();
        v["name"] = serde_json::Value::String(final_name.clone());
        sync_root_card_name(v, &old_name, &final_name);
        let has_id = v
            .get("id")
            .and_then(|x| x.as_str())
            .map(|s| !s.is_empty())
            .unwrap_or(false);
        if !has_id {
            v["id"] = serde_json::Value::String(current_name.clone());
        }
        let data = serde_json::to_string(v).map_err(|e| e.to_string())?;
        write_atomic(&target.join("canvas.json"), data.as_bytes())?;
    }
    let id = canvas_value
        .as_ref()
        .and_then(|v| v.get("id"))
        .and_then(|x| x.as_str())
        .map(|s| s.to_string());
    Ok(serde_json::json!({
        "kind": if is_canvas { "canvas" } else { "folder" },
        "name": final_name,
        "path": entry_rel(&root, &target),
        "id": id
    }))
}

#[tauri::command]
fn move_entry(path: String, dest: String) -> Result<serde_json::Value, String> {
    let root = canvases_root()?;
    let src = resolve_under_canvases(&root, &path)?;
    if !src.is_dir() {
        return Err("目标不存在".to_string());
    }
    if src == root {
        return Err("不能移动根目录".to_string());
    }
    let dest_path = ensure_parent_folder(&root, &dest)?;
    let src_c = fs::canonicalize(&src).map_err(|e| e.to_string())?;
    let dest_c = fs::canonicalize(&dest_path).map_err(|e| e.to_string())?;
    if src_c == dest_c || dest_c.starts_with(&src_c) {
        return Err("不能移动到自身或自身的子文件夹".to_string());
    }
    let parent = src.parent().ok_or("无法获取父目录")?.to_path_buf();
    if fs::canonicalize(&parent).ok().as_deref() == Some(dest_c.as_path()) {
        return Ok(serde_json::json!({
            "kind": if src.join("canvas.json").is_file() { "canvas" } else { "folder" },
            "name": entry_name(&src),
            "path": entry_rel(&root, &src),
            "id": read_canvas_value(&src.join("canvas.json")).ok().and_then(|v| v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()))
        }));
    }
    let base = entry_name(&src);
    let final_name = unique_dir_name(&dest_path, &base, None);
    let target = dest_path.join(&final_name);
    let is_canvas = src.join("canvas.json").is_file();
    let canvas_value = if is_canvas {
        Some(read_canvas_value(&src.join("canvas.json"))?)
    } else {
        None
    };
    rename_dir_robust(&src, &target)?;
    if let Some(mut v) = canvas_value {
        let old_name = v
            .get("name")
            .and_then(|x| x.as_str())
            .unwrap_or(&base)
            .to_string();
        v["name"] = serde_json::Value::String(final_name.clone());
        sync_root_card_name(&mut v, &old_name, &final_name);
        let data = serde_json::to_string(&v).map_err(|e| e.to_string())?;
        write_atomic(&target.join("canvas.json"), data.as_bytes())?;
        return Ok(serde_json::json!({
            "kind": "canvas",
            "name": final_name,
            "path": entry_rel(&root, &target),
            "id": v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string())
        }));
    }
    Ok(serde_json::json!({
        "kind": "folder",
        "name": final_name,
        "path": entry_rel(&root, &target)
    }))
}

#[tauri::command]
fn delete_entries(paths: Vec<String>) -> Result<Vec<serde_json::Value>, String> {
    let root = canvases_root()?;
    let mut rels: Vec<String> = Vec::new();
    for p in paths {
        let comps = rel_components(&p)?;
        if !comps.is_empty() {
            rels.push(comps.join("/"));
        }
    }
    rels.sort_by(|a, b| {
        a.matches('/')
            .count()
            .cmp(&b.matches('/').count())
            .then_with(|| a.cmp(b))
    });
    rels.dedup();
    let mut covered: Vec<String> = Vec::new();
    let mut out = Vec::new();
    for rel in rels {
        if covered
            .iter()
            .any(|c| rel == *c || rel.starts_with(&format!("{}/", c)))
        {
            out.push(serde_json::json!({ "path": rel, "ok": true, "skipped": true }));
            continue;
        }
        let p = match resolve_under_canvases(&root, &rel) {
            Ok(p) => p,
            Err(e) => {
                out.push(serde_json::json!({ "path": rel, "ok": false, "error": e }));
                continue;
            }
        };
        if p == root || !p.exists() {
            out.push(serde_json::json!({ "path": rel, "ok": false, "error": "目标不存在" }));
            continue;
        }
        if !p.is_dir() {
            out.push(serde_json::json!({ "path": rel, "ok": false, "error": "不是目录" }));
            continue;
        }
        match fs::remove_dir_all(&p) {
            Ok(()) => {
                covered.push(rel.clone());
                out.push(serde_json::json!({ "path": rel, "ok": true }));
            }
            Err(e) => {
                out.push(serde_json::json!({
                    "path": rel,
                    "ok": false,
                    "error": e.to_string()
                }));
            }
        }
    }
    Ok(out)
}

/// 兼容旧调用：按稳定 id 查找后重命名。
fn rename_inner(id: &str, name: &str) -> Result<serde_json::Value, String> {
    let root = canvases_root()?;
    let dir = find_canvas_dir_by_id(id)?.ok_or("画布不存在")?;
    let rel = entry_rel(&root, &dir);
    rename_entry(rel, name.to_string())
}

#[tauri::command]
fn rename_canvas(id: String, name: String) -> Result<serde_json::Value, String> {
    rename_inner(&id, &name)
}

/// 旧版本会在启动时按画布名改目录名；现在目录名由用户控制，这里不再改名。
fn sync_names_inner() -> Result<Vec<serde_json::Value>, String> {
    Ok(Vec::new())
}

#[tauri::command]
fn sync_canvas_names() -> Result<Vec<serde_json::Value>, String> {
    sync_names_inner()
}

/// 复制一张图片到目标画布 png/ 下，自动生成不冲突的新文件名。返回新的 png/<name>。
#[tauri::command]
fn copy_asset(from_id: String, name: String, to_id: String) -> Result<String, String> {
    let from_file = Path::new(&name)
        .file_name()
        .ok_or("非法的资源名")?
        .to_string_lossy()
        .to_string();
    let from_dir = canvas_dir(&from_id)?;
    let mut src = from_dir.join("png").join(&from_file);
    if !src.is_file() {
        let old = from_dir.join("assets").join(&from_file);
        if old.is_file() {
            src = old;
        } else {
            let global = vault_dir()?.join("assets").join(&from_file);
            if global.is_file() {
                src = global;
            } else {
                return Err("源图片不存在".to_string());
            }
        }
    }
    let to_dir = canvas_dir(&to_id)?.join("png");
    if from_id == to_id && to_dir.join(&from_file).is_file() {
        return Ok(format!("png/{}", from_file));
    }
    fs::create_dir_all(&to_dir).map_err(|e| e.to_string())?;
    let src_path = Path::new(&from_file);
    let stem = src_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("图片")
        .to_string();
    let ext = src_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    let mut target_name = from_file.clone();
    let mut n = 2;
    while to_dir.join(&target_name).exists() {
        target_name = if ext.is_empty() {
            format!("{} {}", stem, n)
        } else {
            format!("{} {}.{}", stem, n, ext)
        };
        n += 1;
    }
    let bytes = fs::read(&src).map_err(|e| e.to_string())?;
    write_atomic(&to_dir.join(&target_name), &bytes)?;
    Ok(format!("png/{}", target_name))
}

#[tauri::command]
fn save_asset(id: String, name: String, data: String) -> Result<String, String> {
    use base64::Engine as _;
    let dir = assets_dir(&id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let safe = sanitize(&name);
    // 允许直接传 data:image/png;base64,xxxx，也允许只传 base64 本体
    let b64 = data.splitn(2, ',').nth(1).unwrap_or(&data);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| format!("图片解码失败: {}", e))?;
    write_atomic(&dir.join(&safe), &bytes)?;
    Ok(format!("png/{}", safe))
}

/// 按文件名读当前画布 assets/ 下的图片，返回 dataURL。前端拿到直接塞给 <img>。
#[tauri::command]
fn load_asset(id: String, name: String) -> Result<String, String> {
    use base64::Engine as _;
    let file = Path::new(&name)
        .file_name()
        .ok_or("非法的资源名")?;
    let mut p = assets_dir(&id)?.join(file);
    if !p.exists() {
        // 兼容旧数据：png/ 没找到就找同画布旧 assets/，再找迁移前的全局 assets/
        let old = canvas_dir(&id)?.join("assets").join(file);
        p = if old.exists() { old } else { vault_dir()?.join("assets").join(file) };
    }
    let bytes = fs::read(p).map_err(|e| e.to_string())?;
    let ext = Path::new(&name)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let mime = match ext.as_str() {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "tif" | "tiff" => "image/tiff",
        "apng" => "image/apng",
        _ => "image/png",
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{};base64,{}", mime, b64))
}

/// 读取任意本地图片的绝对路径，返回 dataURL。供 Markdown 里的本地图片使用。
#[tauri::command]
fn load_image_path(path: String) -> Result<String, String> {
    use base64::Engine as _;
    let p = PathBuf::from(path.trim());
    if !p.is_absolute() {
        return Err("需要绝对路径".into());
    }
    if !p.is_file() {
        return Err("图片文件不存在".into());
    }
    let meta = fs::metadata(&p).map_err(|e| e.to_string())?;
    if meta.len() > 64 * 1024 * 1024 {
        return Err("图片过大（超过 64MB）".into());
    }
    let ext = p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "avif" => "image/avif",
        "tif" | "tiff" => "image/tiff",
        "apng" => "image/apng",
        _ => return Err("不支持的图片类型".into()),
    };
    let bytes = fs::read(&p).map_err(|e| e.to_string())?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(format!("data:{};base64,{}", mime, b64))
}

#[tauri::command]
fn list_assets(id: String) -> Result<Vec<String>, String> {
    let dir = assets_dir(&id)?;
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(&dir) {
        for e in rd.flatten() {
            if e.path().is_file() {
                if let Some(n) = e.file_name().to_str() {
                    out.push(n.to_string());
                }
            }
        }
    }
    Ok(out)
}

/// 删除当前画布 assets/ 下的某个图片文件（清理编辑产生的副本/孤儿文件）。
#[tauri::command]
fn delete_asset(id: String, name: String) -> Result<(), String> {
    let file = Path::new(&name).file_name().ok_or("非法的资源名")?;
    let p = assets_dir(&id)?.join(file);
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 图片改名：标题即文件名。返回最终的 assets/<name>（重名自动加 " 2"）。
#[tauri::command]
fn rename_asset(id: String, from: String, title: String) -> Result<String, String> {
    let dir = assets_dir(&id)?;
    let from_file = Path::new(&from)
        .file_name()
        .ok_or("非法的资源名")?
        .to_string_lossy()
        .to_string();
    let src = dir.join(&from_file);
    if !src.exists() {
        return Ok(format!("png/{}", from_file));
    }
    let ext = Path::new(&from_file)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_string();
    let mut base: String = sanitize(title.trim())
        .trim_end_matches(|c| c == '.' || c == ' ')
        .to_string();
    if base.chars().count() > 60 {
        base = base.chars().take(60).collect();
    }
    if base.is_empty() {
        base = "未命名".to_string();
    }
    let stem = Path::new(&from_file)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string();
    if base == stem {
        return Ok(format!("png/{}", from_file));
    }
    let mut target = format!("{}.{}", base, ext);
    let mut n = 2;
    while dir.join(&target).exists() {
        target = format!("{} {}.{}", base, n, ext);
        n += 1;
    }
    fs::rename(&src, dir.join(&target)).map_err(|e| e.to_string())?;
    Ok(format!("png/{}", target))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tree_ops_roundtrip() {
        let root = std::env::temp_dir().join(format!(
            "node-note-test-{}-{}",
            std::process::id(),
            now_secs()
        ));
        let _ = fs::remove_dir_all(&root);
        std::env::set_var("NODENOTE_VAULT", &root);

        let folder = create_folder(String::new(), "学习".into()).unwrap();
        let folder_path = folder["path"].as_str().unwrap().to_string();
        let id = "c_test_1".to_string();
        let canvas = create_canvas_dir(id.clone(), "笔记 1".into(), folder_path.clone()).unwrap();
        let canvas_path = canvas["path"].as_str().unwrap().to_string();

        let mut v: serde_json::Value =
            serde_json::from_str(&load_canvas(id.clone()).unwrap()).unwrap();
        write_node_file(
            id.clone(),
            "长文档.md".into(),
            "# 长文档独有内容\n\n正文第二行".into(),
        )
        .unwrap();
        v["rootId"] = serde_json::json!(1);
        v["cards"] = serde_json::json!([
            {"id": 1, "type": "text", "x": 0, "y": 0, "w": 220, "text": "笔记 1"},
            {"id": 2, "type": "text", "x": 0, "y": 100, "w": 220, "file": "md/长文档.md"}
        ]);
        save_canvas(id.clone(), serde_json::to_string(&v).unwrap()).unwrap();

        let renamed = rename_entry(canvas_path, "改名后".into()).unwrap();
        let renamed_path = renamed["path"].as_str().unwrap().to_string();
        assert!(renamed_path.ends_with("改名后"));
        let loaded: serde_json::Value =
            serde_json::from_str(&load_canvas(id.clone()).unwrap()).unwrap();
        assert_eq!(loaded["name"], "改名后");
        assert_eq!(loaded["cards"][0]["text"], "改名后");

        let hits = search_canvases("独有内容".into()).unwrap();
        assert!(hits
            .iter()
            .any(|h| h.card_id == serde_json::json!(2)
                && h.canvas_id == id
                && h.title.contains("独有内容")
                && h.canvas_path == renamed_path));

        let id2 = "c_test_2".to_string();
        let canvas2 = create_canvas_dir(id2.clone(), "目标".into(), folder_path.clone()).unwrap();
        let canvas2_path = canvas2["path"].as_str().unwrap().to_string();
        assert!(canvas2_path.ends_with("目标"));

        let asset = save_asset(
            id.clone(),
            "a.png".into(),
            "data:image/png;base64,iVBORw0KGgo=".into(),
        )
        .unwrap();
        assert_eq!(asset, "png/a.png");
        assert_eq!(
            copy_asset(id.clone(), "a.png".into(), id2.clone()).unwrap(),
            "png/a.png"
        );

        let moved = move_entry(renamed_path, String::new()).unwrap();
        let moved_path = moved["path"].as_str().unwrap().to_string();
        assert!(!moved_path.contains('/'));

        let tree = list_tree().unwrap();
        assert!(tree.iter().any(|e| e.kind == "folder"));
        assert!(tree
            .iter()
            .any(|e| e.kind == "canvas" && e.id.as_deref() == Some(&id)));

        let top = create_folder(String::new(), "项目".into()).unwrap();
        let top_path = top["path"].as_str().unwrap().to_string();
        let nested = move_entry(folder_path.clone(), top_path.clone()).unwrap();
        assert_eq!(nested["path"], "项目/学习");
        let tree = list_tree().unwrap();
        let project = tree.iter().find(|e| e.path == top_path).unwrap();
        assert!(project
            .children
            .as_ref()
            .unwrap()
            .iter()
            .any(|e| e.path == "项目/学习"));

        let out = delete_entries(vec![top_path.clone()]).unwrap();
        assert_eq!(out[0]["ok"], true);
        assert!(!root.join("canvases").join("项目").exists());

        let _ = fs::remove_dir_all(&root);
        std::env::remove_var("NODENOTE_VAULT");
    }
}

fn nodes_dir(id: &str) -> Result<PathBuf, String> {
    Ok(canvas_dir(id)?.join("md"))
}

/// 读一个文字节点的 .md 文件。
#[tauri::command]
fn read_node_file(id: String, name: String) -> Result<String, String> {
    let file = Path::new(&name).file_name().ok_or("非法的文件名")?;
    let p = nodes_dir(&id)?.join(file);
    if p.exists() {
        return fs::read_to_string(p).map_err(|e| e.to_string());
    }
    // 兼容旧数据：md/ 没找到就找旧的 nodes/
    let old = canvas_dir(&id)?.join("nodes").join(file);
    fs::read_to_string(old).map_err(|e| e.to_string())
}

/// 写一个文字节点的 .md 文件。
#[tauri::command]
fn write_node_file(id: String, name: String, content: String) -> Result<(), String> {
    let file = Path::new(&name).file_name().ok_or("非法的文件名")?;
    let dir = nodes_dir(&id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_atomic(&dir.join(file), content.as_bytes())
}

#[tauri::command]
fn delete_node_file(id: String, name: String) -> Result<(), String> {
    let file = Path::new(&name).file_name().ok_or("非法的文件名")?;
    let p = nodes_dir(&id)?.join(file);
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn list_node_files(id: String) -> Result<Vec<String>, String> {
    let dir = nodes_dir(&id)?;
    let mut out = Vec::new();
    if let Ok(rd) = fs::read_dir(&dir) {
        for e in rd.flatten() {
            if e.path().is_file() {
                if let Some(n) = e.file_name().to_str() {
                    out.push(n.to_string());
                }
            }
        }
    }
    Ok(out)
}

/// 写画布目录下的普通文件（目前用于自动生成的 outline.md；只允许文件名，不接受子路径）。
#[tauri::command]
fn write_canvas_file(id: String, name: String, content: String) -> Result<(), String> {
    let file = Path::new(&name).file_name().ok_or("非法的文件名")?;
    let dir = canvas_dir(&id)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    write_atomic(&dir.join(file), content.as_bytes())
}

#[tauri::command]
fn open_vault() -> Result<(), String> {
    let dir = vault_dir()?;
    std::process::Command::new("explorer")
        .arg(dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// 用系统默认浏览器/邮件客户端打开外部链接。只允许 http/https/mailto。
#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    let u = url.trim().to_string();
    let lower = u.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")) {
        return Err("不支持的链接".into());
    }
    if u.chars().any(|c| c.is_control()) {
        return Err("链接包含非法字符".into());
    }
    #[cfg(target_os = "windows")]
    {
        use std::ffi::c_void;
        use std::os::windows::ffi::OsStrExt;

        #[link(name = "shell32")]
        extern "system" {
            fn ShellExecuteW(
                hwnd: *mut c_void,
                lpoperation: *const u16,
                lpfile: *const u16,
                lpparameters: *const u16,
                lpdirectory: *const u16,
                nshowcmd: i32,
            ) -> *mut c_void;
        }

        let wide = |s: &str| -> Vec<u16> {
            std::ffi::OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
        };
        let verb = wide("open");
        let target = wide(&u);
        // ShellExecuteW 直接调用系统外壳，不依赖额外的 helper 进程；
        // 返回值 <= 32 表示失败（> 32 为成功）。
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if (result as isize) <= 32 {
            return Err(format!("无法打开链接（错误码 {}）", result as isize));
        }
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open").arg(&u).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open").arg(&u).spawn().map_err(|e| e.to_string())?;
        return Ok(());
    }
    #[allow(unreachable_code)]
    Err("当前系统不支持打开链接".into())
}

/// 启动日志：优先写到 exe 旁边（便携目录一定可写），退而求其次写 %TEMP%。
/// 用户那边“窗口一闪就退”时，靠它定位是启动阶段哪一步崩的。
fn boot_log(msg: &str) {
    use std::io::Write;
    let stamp = format!("[{}] {}", now_secs(), msg);
    let mut targets: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            targets.push(dir.join("node-note-boot.log"));
        }
    }
    targets.push(std::env::temp_dir().join("node-note-boot.log"));

    for p in targets {
        if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&p) {
            let _ = writeln!(f, "{}", stamp);
            // 写到第一个能写的地方就够了
            break;
        }
    }
}

/// WebView2 用户数据目录。
/// 优先放在 exe 旁边的 `.webview`（便携目录，和笔记数据同一层，确定可写），
/// 写不进去再退到 %TEMP%。
/// 之所以不用默认的 %LOCALAPPDATA%\<identifier>：那个目录一旦被管理员运行创建过，
/// 就会变成高完整性级别，普通权限写不进去，表现为窗口一闪就退。
fn webview_data_dir() -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join(".webview"));
        }
    }
    candidates.push(std::env::temp_dir().join("node-note-webview"));

    for c in &candidates {
        if fs::create_dir_all(c).is_ok() {
            return c.clone();
        }
    }
    std::env::temp_dir().join("node-note-webview")
}

fn main() {
    boot_log("start");
    boot_log(&format!(
        "cwd={:?} exe={:?} TMP={:?} TEMP={:?}",
        std::env::current_dir().ok(),
        std::env::current_exe().ok(),
        std::env::var("TMP").ok(),
        std::env::var("TEMP").ok()
    ));

    let udf = webview_data_dir();
    boot_log(&format!("webview data dir: {:?}", udf));

    // 诊断用：把内嵌的前端资源原样导出（node-note.exe --dump-assets <目录>）
    if let Some(pos) = std::env::args().position(|a| a == "--dump-assets") {
        let dir = PathBuf::from(std::env::args().nth(pos + 1).unwrap_or_else(|| ".".into()));
        let ctx: tauri::Context<tauri::Wry> = tauri::generate_context!();
        let mut n = 0usize;
        for (name, bytes) in ctx.assets.iter() {
            let rel = name.trim_start_matches('/');
            let p = dir.join(rel);
            if let Some(parent) = p.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if fs::write(&p, &bytes).is_ok() {
                n += 1;
            }
        }
        println!("dumped {} assets to {:?}", n, dir);
        std::process::exit(0);
    }

    // 给自动迁移留一个无界面入口：node-note.exe --migrate-only
    if std::env::args().any(|a| a == "--migrate-only") {
        match migrate_inner() {
            Ok((moved, copied, missing)) => {
                boot_log(&format!(
                    "migrate-only: {} canvases, {} assets, {} missing",
                    moved, copied, missing
                ));
                println!("migrated {} canvases, {} assets, {} missing", moved, copied, missing);
                std::process::exit(0);
            }
            Err(e) => {
                boot_log(&format!("migrate-only failed: {}", e));
                eprintln!("migration failed: {}", e);
                std::process::exit(1);
            }
        }
    }

    // 无界面：把 id 命名的目录同步成画布名（测试用）
    if std::env::args().any(|a| a == "--sync-names-only") {
        match sync_names_inner() {
            Ok(list) => {
                boot_log(&format!("sync-names-only: {} renamed", list.len()));
                println!("{}", serde_json::to_string(&list).unwrap_or_default());
                std::process::exit(0);
            }
            Err(e) => {
                boot_log(&format!("sync-names-only failed: {}", e));
                eprintln!("sync failed: {}", e);
                std::process::exit(1);
            }
        }
    }

    // 无界面：改一个画布的名字（测试用）：--rename-only <id> <新名字>
    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--rename-only") {
        match (args.get(pos + 1), args.get(pos + 2)) {
            (Some(id), Some(name)) => match rename_inner(id, name) {
                Ok(v) => {
                    println!("{}", serde_json::to_string(&v).unwrap_or_default());
                    std::process::exit(0);
                }
                Err(e) => {
                    eprintln!("rename failed: {}", e);
                    std::process::exit(1);
                }
            },
            _ => {
                eprintln!("usage: --rename-only <id> <name>");
                std::process::exit(2);
            }
        }
    }

    // panic 也要落日志，否则发行版（windows_subsystem）什么都不显示
    std::panic::set_hook(Box::new(|info| {
        boot_log(&format!("panic: {}", info));
    }));

    boot_log("building tauri app");
    let app = tauri::Builder::default()
        .setup(move |app| {
            let builder = tauri::WebviewWindowBuilder::new(
                app,
                "node-note",
                tauri::WebviewUrl::App("index.html".into()),
            )
            // 侧边栏用 HTML5 拖拽移动画布/文件夹；启用系统拖放会拦截页面拖拽事件。
            .disable_drag_drop_handler()
            .title("Node 笔记")
            .inner_size(1440.0, 900.0)
            .resizable(true)
            .data_directory(udf.clone());

            match builder.build() {
                Ok(_) => boot_log("window created"),
                Err(e) => {
                    boot_log(&format!("window build failed: {}", e));
                    return Err(Box::new(e) as Box<dyn std::error::Error>);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            vault_path,
            canvases_path,
            migrate_storage,
            sync_canvas_names,
            list_canvases,
            list_tree,
            search_canvases,
            create_folder,
            create_canvas_dir,
            rename_entry,
            move_entry,
            delete_entries,
            load_canvas,
            save_canvas,
            delete_canvas,
            rename_canvas,
            save_asset,
            copy_asset,
            load_asset,
            load_image_path,
            list_assets,
            delete_asset,
            rename_asset,
            read_node_file,
            write_node_file,
            delete_node_file,
            list_node_files,
            write_canvas_file,
            open_vault,
            open_url
        ])
        .run(tauri::generate_context!());

    match app {
        Ok(()) => boot_log("exit: ok"),
        Err(e) => {
            boot_log(&format!("run failed: {}", e));
            panic!("error while running tauri application: {}", e);
        }
    }
}
