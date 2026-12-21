use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct StartupItem {
    pub label: String,
    pub path: String,
    pub scope: String, // "user" | "global" | "daemon"
    pub program: String,
    pub run_at_load: bool,
    pub keep_alive: bool,
    pub disabled: bool,
    pub running_pid: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ListeningPort {
    pub pid: u32,
    pub process: String,
    pub user: String,
    pub protocol: String,
    pub address: String,
    pub port: u16,
    pub ip_versions: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SystemInfoSection {
    pub title: String,
    pub rows: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SystemInfoPayload {
    pub category: String,
    pub sections: Vec<SystemInfoSection>,
    pub raw_text: String,
}

fn current_uid() -> String {
    Command::new("/usr/bin/id")
        .arg("-u")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit()))
        .unwrap_or_else(|| "501".to_string())
}

pub fn parse_launchctl_disabled(text: &str) -> HashMap<String, bool> {
    let mut map = HashMap::new();
    for line in text.lines() {
        let trimmed = line.trim();
        let Some((lhs, rhs)) = trimmed.split_once("=>") else {
            continue;
        };
        let label = lhs.trim().trim_matches('"');
        if label.is_empty() {
            continue;
        }
        let state = rhs.trim();
        if state == "disabled" || state == "true" {
            map.insert(label.to_string(), true);
        } else if state == "enabled" || state == "false" {
            map.insert(label.to_string(), false);
        }
    }
    map
}

pub fn parse_launchctl_pids(text: &str) -> HashMap<String, u32> {
    let mut map = HashMap::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("PID") {
            continue;
        }
        let mut parts = trimmed.splitn(3, '\t');
        let Some(pid_s) = parts.next() else {
            continue;
        };
        let Some(_status) = parts.next() else {
            continue;
        };
        let Some(label) = parts.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if let Ok(pid) = pid_s.trim().parse::<u32>() {
            if pid > 0 {
                map.insert(label.to_string(), pid);
            }
        }
    }
    map
}

fn read_plist_json(path: &Path) -> Option<serde_json::Value> {
    let out = Command::new("/usr/bin/plutil")
        .args(["-convert", "json", "-o", "-"])
        .arg(path)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    serde_json::from_slice(&out.stdout).ok()
}

fn extract_program(val: &serde_json::Value) -> String {
    if let Some(p) = val.get("Program").and_then(|v| v.as_str()) {
        return p.trim().to_string();
    }
    if let Some(arr) = val.get("ProgramArguments").and_then(|v| v.as_array()) {
        let joined = arr
            .iter()
            .filter_map(|v| v.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        if !joined.trim().is_empty() {
            return joined;
        }
    }
    String::new()
}

fn scope_rank(scope: &str) -> u8 {
    match scope {
        "user" => 0,
        "global" => 1,
        "daemon" => 2,
        _ => 3,
    }
}

fn scan_agents_dir(
    dir: &Path,
    scope: &str,
    disabled_overrides: &HashMap<String, bool>,
    running_pids: &HashMap<String, u32>,
    out: &mut Vec<StartupItem>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("plist") {
            continue;
        }
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("unknown")
            .to_string();
        let path_str = path.to_string_lossy().to_string();

        if let Some(val) = read_plist_json(&path) {
            let label = val
                .get("Label")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&stem)
                .to_string();
            let program = extract_program(&val);
            let run_at_load = val
                .get("RunAtLoad")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let keep_alive = match val.get("KeepAlive") {
                Some(serde_json::Value::Bool(b)) => *b,
                Some(serde_json::Value::Object(m)) => !m.is_empty(),
                _ => false,
            };
            let plist_disabled = val
                .get("Disabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let disabled = disabled_overrides
                .get(&label)
                .copied()
                .unwrap_or(plist_disabled);
            let running_pid = running_pids.get(&label).copied();

            out.push(StartupItem {
                label,
                path: path_str,
                scope: scope.to_string(),
                program,
                run_at_load,
                keep_alive,
                disabled,
                running_pid,
            });
        } else {
            let disabled = disabled_overrides.get(&stem).copied().unwrap_or(false);
            let running_pid = running_pids.get(&stem).copied();
            out.push(StartupItem {
                label: stem,
                path: path_str,
                scope: scope.to_string(),
                program: "(Tidak dapat membaca plist)".to_string(),
                run_at_load: false,
                keep_alive: false,
                disabled,
                running_pid,
            });
        }
    }
}

#[tauri::command]
pub async fn list_startup_items() -> Result<Vec<StartupItem>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let uid = current_uid();
        let disabled_overrides = Command::new("/bin/launchctl")
            .args(["print-disabled", &format!("gui/{uid}")])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| parse_launchctl_disabled(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default();

        let running_pids = Command::new("/bin/launchctl")
            .arg("list")
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| parse_launchctl_pids(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default();

        let mut items = Vec::new();
        if let Ok(home) = std::env::var("HOME") {
            let user_dir = PathBuf::from(home).join("Library/LaunchAgents");
            scan_agents_dir(&user_dir, "user", &disabled_overrides, &running_pids, &mut items);
        }
        scan_agents_dir(
            Path::new("/Library/LaunchAgents"),
            "global",
            &disabled_overrides,
            &running_pids,
            &mut items,
        );
        scan_agents_dir(
            Path::new("/Library/LaunchDaemons"),
            "daemon",
            &disabled_overrides,
            &running_pids,
            &mut items,
        );

        items.sort_by(|a, b| {
            scope_rank(&a.scope)
                .cmp(&scope_rank(&b.scope))
                .then_with(|| a.label.to_lowercase().cmp(&b.label.to_lowercase()))
        });
        Ok(items)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn toggle_startup_item(
    label: String,
    path: String,
    enable: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let home = std::env::var("HOME").map_err(|_| "HOME tidak ditemukan".to_string())?;
        let allowed_root = PathBuf::from(home).join("Library/LaunchAgents");
        let canonical_root = allowed_root
            .canonicalize()
            .unwrap_or_else(|_| allowed_root.clone());

        let target = PathBuf::from(&path);
        if target.extension().and_then(|e| e.to_str()) != Some("plist") {
            return Err("Hanya file .plist LaunchAgents pengguna yang diizinkan.".into());
        }
        let canonical_target = target
            .canonicalize()
            .map_err(|e| format!("File tidak ditemukan: {e}"))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err(
                "Hanya LaunchAgents milik pengguna (~/Library/LaunchAgents) yang dapat diubah tanpa sudo."
                    .into(),
            );
        }

        let uid = current_uid();
        let domain = format!("gui/{uid}");
        let service = format!("{domain}/{label}");
        let action = if enable { "enable" } else { "disable" };

        let out = Command::new("/bin/launchctl")
            .args([action, &service])
            .output()
            .map_err(|e| format!("Gagal menjalankan launchctl: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                format!("launchctl {action} gagal")
            } else {
                err
            });
        }

        let sub = if enable { "bootstrap" } else { "bootout" };
        let _ = Command::new("/bin/launchctl")
            .args([sub, &domain])
            .arg(&canonical_target)
            .output();

        Ok(if enable {
            format!("{label} berhasil diaktifkan.")
        } else {
            format!("{label} berhasil dinonaktifkan.")
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn parse_ps_comm_map(text: &str) -> HashMap<u32, String> {
    let mut map = HashMap::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(2, char::is_whitespace);
        let Some(pid_s) = parts.next() else {
            continue;
        };
        let Some(comm_raw) = parts.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if let Ok(pid) = pid_s.parse::<u32>() {
            let name = comm_raw
                .rsplit('/')
                .next()
                .unwrap_or(comm_raw)
                .trim()
                .to_string();
            if !name.is_empty() {
                map.insert(pid, name);
            }
        }
    }
    map
}

pub fn parse_lsof_ports(lsof_text: &str, proc_map: &HashMap<u32, String>) -> Vec<ListeningPort> {
    let mut dedup: BTreeMap<(u16, u32, String), ListeningPort> = BTreeMap::new();

    for line in lsof_text.lines().skip(1) {
        let cols: Vec<&str> = line.split_whitespace().collect();
        if cols.len() < 9 {
            continue;
        }
        let command = cols[0];
        let Ok(pid) = cols[1].parse::<u32>() else {
            continue;
        };
        let user = cols[2];
        let ip_ver = cols[4]; // IPv4 / IPv6
        let protocol = cols[7]; // TCP / UDP

        let name_idx = if cols.last().copied() == Some("(LISTEN)") && cols.len() >= 2 {
            cols.len() - 2
        } else {
            cols.len() - 1
        };
        let endpoint = cols[name_idx];
        let Some((addr_raw, port_s)) = endpoint.rsplit_once(':') else {
            continue;
        };
        let Ok(port) = port_s.parse::<u16>() else {
            continue;
        };
        let address = addr_raw.trim_matches(|c| c == '[' || c == ']').to_string();
        let process = proc_map
            .get(&pid)
            .cloned()
            .unwrap_or_else(|| command.to_string());

        let key = (port, pid, address.clone());
        dedup
            .entry(key)
            .and_modify(|existing| {
                if !existing.ip_versions.iter().any(|v| v == ip_ver) {
                    existing.ip_versions.push(ip_ver.to_string());
                    existing.ip_versions.sort();
                }
            })
            .or_insert_with(|| ListeningPort {
                pid,
                process,
                user: user.to_string(),
                protocol: protocol.to_string(),
                address,
                port,
                ip_versions: vec![ip_ver.to_string()],
            });
    }

    dedup.into_values().collect()
}

#[tauri::command]
pub async fn list_listening_ports() -> Result<Vec<ListeningPort>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let proc_map = Command::new("/bin/ps")
            .args(["-axo", "pid=,comm="])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| parse_ps_comm_map(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default();

        let out = Command::new("/usr/sbin/lsof")
            .args(["-nP", "-iTCP", "-sTCP:LISTEN"])
            .output()
            .map_err(|e| format!("Gagal menjalankan lsof: {e}"))?;

        let text = String::from_utf8_lossy(&out.stdout);
        Ok(parse_lsof_ports(&text, &proc_map))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn kill_port_process(pid: u32, force: bool) -> Result<String, String> {
    if pid <= 1 {
        return Err("PID sistem (0/1) dilindungi dan tidak boleh dihentikan.".into());
    }
    if pid == std::process::id() {
        return Err("Tidak dapat menghentikan proses My Mole sendiri.".into());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let sig = if force { "-KILL" } else { "-TERM" };
        let out = Command::new("/bin/kill")
            .args([sig, &pid.to_string()])
            .output()
            .map_err(|e| format!("Gagal menjalankan kill: {e}"))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() {
                format!("Gagal menghentikan PID {pid}.")
            } else {
                err
            });
        }
        Ok(if force {
            format!("Proses PID {pid} dihentikan paksa (SIGKILL).")
        } else {
            format!("Sinyal penghentian (SIGTERM) dikirim ke PID {pid}.")
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

pub fn parse_system_profiler_text(text: &str) -> Vec<SystemInfoSection> {
    let mut sections: Vec<SystemInfoSection> = Vec::new();
    let mut headers: Vec<(usize, String)> = Vec::new();
    let mut current: Option<SystemInfoSection> = None;

    let flush_current = |cur: &mut Option<SystemInfoSection>, out: &mut Vec<SystemInfoSection>| {
        if let Some(sec) = cur.take() {
            if !sec.rows.is_empty() {
                out.push(sec);
            }
        }
    };

    for raw in text.lines() {
        if raw.trim().is_empty() {
            continue;
        }
        let indent = raw.chars().take_while(|c| *c == ' ').count();
        let trimmed = raw.trim();

        if let Some(title_raw) = trimmed.strip_suffix(':') {
            flush_current(&mut current, &mut sections);
            while let Some((prev_indent, _)) = headers.last() {
                if *prev_indent >= indent {
                    headers.pop();
                } else {
                    break;
                }
            }
            headers.push((indent, title_raw.trim().to_string()));
            let title = if headers.len() >= 2 {
                headers[headers.len() - 2..]
                    .iter()
                    .map(|(_, t)| t.as_str())
                    .collect::<Vec<_>>()
                    .join(" · ")
            } else {
                headers
                    .last()
                    .map(|(_, t)| t.clone())
                    .unwrap_or_else(|| title_raw.trim().to_string())
            };
            current = Some(SystemInfoSection {
                title,
                rows: Vec::new(),
            });
            continue;
        }

        if let Some((k, v)) = trimmed.split_once(':') {
            let key = k.trim();
            let val = v.trim();
            if !key.is_empty() && !val.is_empty() {
                if current.is_none() {
                    current = Some(SystemInfoSection {
                        title: "Informasi Umum".to_string(),
                        rows: Vec::new(),
                    });
                }
                if let Some(sec) = current.as_mut() {
                    sec.rows.push((key.to_string(), val.to_string()));
                }
            }
        }
    }

    flush_current(&mut current, &mut sections);
    sections
}

#[tauri::command]
pub async fn fetch_system_info(category: String) -> Result<SystemInfoPayload, String> {
    let data_type = match category.as_str() {
        "hardware" => "SPHardwareDataType",
        "displays" => "SPDisplaysDataType",
        "memory" => "SPMemoryDataType",
        "storage" => "SPStorageDataType",
        "network" => "SPNetworkDataType",
        "power" => "SPPowerDataType",
        "audio" => "SPAudioDataType",
        "bluetooth" => "SPBluetoothDataType",
        other => return Err(format!("Kategori info sistem tidak dikenal: {other}")),
    };

    tauri::async_runtime::spawn_blocking(move || {
        let out = Command::new("/usr/sbin/system_profiler")
            .arg(data_type)
            .output()
            .map_err(|e| format!("Gagal menjalankan system_profiler: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let raw_text = String::from_utf8_lossy(&out.stdout).to_string();
        let sections = parse_system_profiler_text(&raw_text);
        Ok(SystemInfoPayload {
            category,
            sections,
            raw_text,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_launchctl_disabled_and_pids() {
        let disabled_sample = r#"
	disabled services = {
		"com.docker.helper" => enabled
		"com.google.GoogleUpdater.wake" => disabled
		"com.tuxera.ntfs.agent" => true
		"com.example.off" => false
	}
"#;
        let map = parse_launchctl_disabled(disabled_sample);
        assert_eq!(map.get("com.docker.helper"), Some(&false));
        assert_eq!(map.get("com.google.GoogleUpdater.wake"), Some(&true));
        assert_eq!(map.get("com.tuxera.ntfs.agent"), Some(&true));
        assert_eq!(map.get("com.example.off"), Some(&false));

        let list_sample = "PID\tStatus\tLabel\n438\t0\tcom.apple.Finder\n-\t0\tcom.example.idle\n";
        let pids = parse_launchctl_pids(list_sample);
        assert_eq!(pids.get("com.apple.Finder"), Some(&438));
        assert_eq!(pids.get("com.example.idle"), None);
    }

    #[test]
    fn parses_and_deduplicates_lsof_ports() {
        let lsof = "\
COMMAND     PID     USER   FD   TYPE             DEVICE SIZE/OFF NODE NAME\n\
ControlCe   420 mteguhfh    8u  IPv4 0xbf0a7d07      0t0  TCP *:7000 (LISTEN)\n\
ControlCe   420 mteguhfh    9u  IPv6 0x76a4a286      0t0  TCP *:7000 (LISTEN)\n\
Antigravi 42893 mteguhfh   69u  IPv4 0xbab3bd22      0t0  TCP 127.0.0.1:51205 (LISTEN)\n";
        let mut procs = HashMap::new();
        procs.insert(420, "ControlCenter".to_string());
        procs.insert(42893, "Antigravity".to_string());

        let ports = parse_lsof_ports(lsof, &procs);
        assert_eq!(ports.len(), 2);
        assert_eq!(ports[0].port, 7000);
        assert_eq!(ports[0].process, "ControlCenter");
        assert_eq!(ports[0].ip_versions, vec!["IPv4", "IPv6"]);
        assert_eq!(ports[1].port, 51205);
        assert_eq!(ports[1].address, "127.0.0.1");
        assert_eq!(ports[1].process, "Antigravity");
    }

    #[test]
    fn parses_system_profiler_sections() {
        let text = concat!(
            "Power:\n",
            "\n",
            "    Battery Information:\n",
            "      Charge Information:\n",
            "          Fully Charged: Yes\n",
            "          State of Charge (%): 100\n",
            "      Health Information:\n",
            "          Cycle Count: 149\n",
            "          Condition: Normal\n",
        );
        let sections = parse_system_profiler_text(text);
        assert_eq!(sections.len(), 2);
        assert_eq!(sections[0].title, "Battery Information · Charge Information");
        assert_eq!(sections[0].rows[0], ("Fully Charged".into(), "Yes".into()));
        assert_eq!(sections[1].title, "Battery Information · Health Information");
        assert_eq!(sections[1].rows[1], ("Condition".into(), "Normal".into()));
    }
}
