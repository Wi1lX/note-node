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

fn canvas_dir(id: &str) -> Result<PathBuf, String> {
    Ok(vault_dir()?.join("canvases").join(sanitize(id)))
}

fn canvas_file(id: &str) -> Result<PathBuf, String> {
    Ok(canvas_dir(id)?.join("canvas.json"))
}

fn assets_dir(id: &str) -> Result<PathBuf, String> {
    Ok(canvas_dir(id)?.join("assets"))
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
        fs::create_dir_all(dir.join("assets")).map_err(|e| e.to_string())?;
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
                let to = dir.join("assets").join(&name);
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
    fs::create_dir_all(dir.join("assets")).map_err(|e| e.to_string())?;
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
    Ok(format!("assets/{}", safe))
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
        // 兼容迁移前的全局 assets/
        p = vault_dir()?.join("assets").join(file);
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

#[tauri::command]
fn open_vault() -> Result<(), String> {
    let dir = vault_dir()?;
    std::process::Command::new("explorer")
        .arg(dir)
        .spawn()
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn main() {
    // 给自动迁移留一个无界面入口：node-note.exe --migrate-only
    if std::env::args().any(|a| a == "--migrate-only") {
        match migrate_inner() {
            Ok((moved, copied, missing)) => {
                println!("migrated {} canvases, {} assets, {} missing", moved, copied, missing);
                std::process::exit(0);
            }
            Err(e) => {
                eprintln!("migration failed: {}", e);
                std::process::exit(1);
            }
        }
    }

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            vault_path,
            migrate_storage,
            list_canvases,
            load_canvas,
            save_canvas,
            delete_canvas,
            save_asset,
            load_asset,
            open_vault
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
