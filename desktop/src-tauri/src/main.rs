#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Path, PathBuf};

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

fn canvas_dir(id: &str) -> Result<PathBuf, String> {
    Ok(vault_dir()?.join("canvases").join(sanitize(id)))
}

fn canvas_file(id: &str) -> Result<PathBuf, String> {
    Ok(canvas_dir(id)?.join("canvas.json"))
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

#[tauri::command]
fn list_canvases() -> Result<Vec<CanvasEntry>, String> {
    let _ = migrate_inner();
    let dir = vault_dir()?.join("canvases");
    let mut out: Vec<CanvasEntry> = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let p = entry.map_err(|e| e.to_string())?.path();
        if !p.is_dir() {
            continue;
        }
        let cj = p.join("canvas.json");
        if !cj.exists() {
            continue;
        }
        let id = match p.file_name() {
            Some(s) => s.to_string_lossy().to_string(),
            None => continue,
        };
        let raw = fs::read_to_string(&cj).unwrap_or_default();
        let raw = raw.trim_start_matches('\u{feff}');
        let parsed: serde_json::Value =
            serde_json::from_str(raw).unwrap_or(serde_json::Value::Null);
        let name = parsed
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| id.clone());
        let updated = fs::metadata(&cj)
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(CanvasEntry { id, name, updated });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

#[tauri::command]
fn load_canvas(id: String) -> Result<String, String> {
    let p = canvas_file(&id)?;
    if p.exists() {
        return fs::read_to_string(p).map_err(|e| e.to_string());
    }
    // 兼容还没迁移的扁平文件
    let legacy = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&id)));
    fs::read_to_string(legacy).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_canvas(id: String, json: String) -> Result<(), String> {
    let dir = canvas_dir(&id)?;
    fs::create_dir_all(dir.join("png")).map_err(|e| e.to_string())?;
    fs::write(dir.join("canvas.json"), json).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_canvas(id: String) -> Result<(), String> {
    let dir = canvas_dir(&id)?;
    if dir.exists() {
        return fs::remove_dir_all(dir).map_err(|e| e.to_string());
    }
    let legacy = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&id)));
    if legacy.exists() {
        fs::remove_file(legacy).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 改名：更新 JSON 里的 name/id，并把画布目录改成同名目录。
/// 目标目录被占用时自动加序号（"名字 2"）。返回最终 id 和显示名。
fn rename_inner(id: &str, name: &str) -> Result<serde_json::Value, String> {
    let canvases = vault_dir()?.join("canvases");
    let old_id = sanitize(id);
    let old_dir = canvases.join(&old_id);
    if !old_dir.exists() {
        return Err("画布不存在".to_string());
    }

    let cj = old_dir.join("canvas.json");
    let raw = fs::read_to_string(&cj).unwrap_or_default();
    let raw = raw.trim_start_matches('\u{feff}');
    let mut v: serde_json::Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;

    let base = safe_dir_name(name);
    let new_id = if base == old_id {
        base
    } else {
        unique_dir_name(&canvases, &base, Some(&old_id))
    };

    v["name"] = serde_json::Value::String(name.to_string());
    v["id"] = serde_json::Value::String(new_id.clone());
    fs::write(&cj, serde_json::to_string(&v).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;

    if new_id != old_id {
        fs::rename(&old_dir, canvases.join(&new_id)).map_err(|e| e.to_string())?;
    }

    Ok(serde_json::json!({ "id": new_id, "name": name }))
}

#[tauri::command]
fn rename_canvas(id: String, name: String) -> Result<serde_json::Value, String> {
    rename_inner(&id, &name)
}

/// 启动时把「id 命名的目录」统一改成「画布名命名的目录」。
/// 返回改名记录（from → to），前端用来修正"上次打开的画布"。
fn sync_names_inner() -> Result<Vec<serde_json::Value>, String> {
    let canvases = vault_dir()?.join("canvases");
    let mut renames: Vec<serde_json::Value> = Vec::new();

    let mut dirs: Vec<PathBuf> = Vec::new();
    for entry in fs::read_dir(&canvases).map_err(|e| e.to_string())? {
        let p = entry.map_err(|e| e.to_string())?.path();
        if p.is_dir() && p.join("canvas.json").exists() {
            dirs.push(p);
        }
    }

    for d in dirs {
        let dirname = match d.file_name() {
            Some(n) => n.to_string_lossy().to_string(),
            None => continue,
        };
        let cj = d.join("canvas.json");
        let raw = fs::read_to_string(&cj).unwrap_or_default();
        let raw = raw.trim_start_matches('\u{feff}');
        let mut v: serde_json::Value = match serde_json::from_str(raw) {
            Ok(v) => v,
            Err(_) => continue,
        };
        let name = v
            .get("name")
            .and_then(|s| s.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if name.is_empty() {
            continue;
        }
        let base = safe_dir_name(&name);
        if base == dirname {
            continue;
        }
        let cand = unique_dir_name(&canvases, &base, Some(&dirname));
        if cand == dirname {
            continue;
        }
        if fs::rename(&d, canvases.join(&cand)).is_err() {
            continue;
        }
        v["id"] = serde_json::Value::String(cand.clone());
        let cj2 = canvases.join(&cand).join("canvas.json");
        let _ = fs::write(
            &cj2,
            serde_json::to_string(&v).unwrap_or_else(|_| "{}".to_string()),
        );
        renames.push(serde_json::json!({ "from": dirname, "to": cand }));
    }

    Ok(renames)
}

#[tauri::command]
fn sync_canvas_names() -> Result<Vec<serde_json::Value>, String> {
    sync_names_inner()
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
    fs::write(dir.join(&safe), bytes).map_err(|e| e.to_string())?;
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
    fs::write(dir.join(file), content).map_err(|e| e.to_string())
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
    fs::write(dir.join(file), content).map_err(|e| e.to_string())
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
            migrate_storage,
            sync_canvas_names,
            list_canvases,
            load_canvas,
            save_canvas,
            delete_canvas,
            rename_canvas,
            save_asset,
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
