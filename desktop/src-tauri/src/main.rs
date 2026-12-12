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

#[tauri::command]
fn vault_path() -> Result<String, String> {
    Ok(vault_dir()?.to_string_lossy().to_string())
}

#[tauri::command]
fn list_canvases() -> Result<Vec<String>, String> {
    let dir = vault_dir()?.join("canvases");
    let mut out: Vec<String> = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let p = entry.map_err(|e| e.to_string())?.path();
        if p.extension().map(|x| x == "json").unwrap_or(false) {
            if let Some(stem) = p.file_stem() {
                out.push(stem.to_string_lossy().to_string());
            }
        }
    }
    out.sort();
    Ok(out)
}

#[tauri::command]
fn load_canvas(name: String) -> Result<String, String> {
    let p = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&name)));
    fs::read_to_string(p).map_err(|e| e.to_string())
}

#[tauri::command]
fn save_canvas(name: String, json: String) -> Result<(), String> {
    let p = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&name)));
    fs::write(p, json).map_err(|e| e.to_string())
}

#[tauri::command]
fn delete_canvas(name: String) -> Result<(), String> {
    let p = vault_dir()?.join("canvases").join(format!("{}.json", sanitize(&name)));
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn save_asset(name: String, data: Vec<u8>) -> Result<String, String> {
    let dir = vault_dir()?.join("assets");
    let safe = sanitize(&name);
    fs::write(dir.join(&safe), data).map_err(|e| e.to_string())?;
    Ok(format!("assets/{}", safe))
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
            open_vault
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
