#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::PathBuf;

/// 数据目录优先级：
/// 1. 环境变量 NODENOTE_VAULT（手动指定）
/// 2. exe 同级的 NodeNotesData（便携模式，推荐）
/// 3. 兜底：%USERPROFILE%\Documents\NodeNotes（仅当上一步不可写）
fn vault_dir() -> Result<PathBuf, String> {
    if let Ok(custom) = std::env::var("NODENOTE_VAULT") {
        if !custom.trim().is_empty() {
            let d = PathBuf::from(custom);
            fs::create_dir_all(d.join("canvases")).map_err(|e| e.to_string())?;
            fs::create_dir_all(d.join("assets")).map_err(|e| e.to_string())?;
            return Ok(d);
        }
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(base) = exe.parent() {
            let d = base.join("NodeNotesData");
            if fs::create_dir_all(d.join("canvases")).is_ok() && fs::create_dir_all(d.join("assets")).is_ok() {
                return Ok(d);
            }
        }
    }

    let base = std::env::var("USERPROFILE").map_err(|e| e.to_string())?;
    let d = PathBuf::from(base).join("Documents").join("NodeNotes");
    fs::create_dir_all(d.join("canvases")).map_err(|e| e.to_string())?;
    fs::create_dir_all(d.join("assets")).map_err(|e| e.to_string())?;
    Ok(d)
}

fn sanitize(name: &str) -> String {
    const BAD: &[char] = &['\\', '/', ':', '*', '?', '"', '<', '>', '|'];
    name.chars().map(|c| if BAD.contains(&c) { '_' } else { c }).collect()
}

/// 侧边栏的一项。文件名（= id）和显示名分开：
/// 改名只改 JSON 里的 name，不动文件。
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

#[tauri::command]
fn list_canvases() -> Result<Vec<CanvasEntry>, String> {
    let dir = vault_dir()?.join("canvases");
    let mut out: Vec<CanvasEntry> = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let p = entry.map_err(|e| e.to_string())?.path();
        if !p.extension().map(|x| x == "json").unwrap_or(false) {
            continue;
        }
        let id = match p.file_stem() {
            Some(s) => s.to_string_lossy().to_string(),
            None => continue,
        };
        if id.is_empty() {
            continue;
        }
        let raw = fs::read_to_string(&p).unwrap_or_default();
        let parsed: serde_json::Value =
            serde_json::from_str(&raw).unwrap_or(serde_json::Value::Null);
        let name = parsed
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| id.clone());
        let updated = fs::metadata(&p)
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
    let p = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&id)));
    fs::read_to_string(p).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_canvas(id: String, json: String) -> Result<(), String> {
    let p = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&id)));
    fs::write(p, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_canvas(id: String) -> Result<(), String> {
    let p = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&id)));
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn save_asset(name: String, data: String) -> Result<String, String> {
    use base64::Engine as _;
    let dir = vault_dir()?.join("assets");
    let safe = sanitize(&name);
    // 允许直接传 data:image/png;base64,xxxx，也允许只传 base64 本体
    let b64 = data.splitn(2, ',').nth(1).unwrap_or(&data);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|e| format!("图片解码失败: {}", e))?;
    fs::write(dir.join(&safe), bytes).map_err(|e| e.to_string())?;
    Ok(format!("assets/{}", safe))
}

/// 按文件名读 assets/ 下的图片，返回 dataURL。前端拿到直接塞给 <img>。
#[tauri::command]
fn load_asset(name: String) -> Result<String, String> {
    use base64::Engine as _;
    let dir = vault_dir()?.join("assets");
    let file = std::path::Path::new(&name)
        .file_name()
        .ok_or("非法的资源名")?;
    let bytes = fs::read(dir.join(file)).map_err(|e| e.to_string())?;
    let ext = std::path::Path::new(&name)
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
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            vault_path,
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
