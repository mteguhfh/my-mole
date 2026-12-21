use std::collections::HashMap;
use std::process::Command;

use serde::Serialize;

use crate::smc_raw::{FanInfo, Smc, TempSensor, TempsInfo};

#[derive(Debug, Clone, Serialize)]
pub struct GpuLiveMetric {
    pub id: String,
    pub io_class: String,
    pub name: String,
    pub usage: Option<f64>,
    pub temp: Option<f64>,
    pub vram_used: Option<u64>,
    pub vram_total: Option<u64>,
    pub core_clock_mhz: Option<u64>,
    pub mem_clock_mhz: Option<u64>,
    pub power_w: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LiveProcess {
    pub pid: u32,
    pub name: String,
    pub cpu: f64,
    pub memory_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct LiveMetrics {
    pub temps: TempsInfo,
    pub sensors: Vec<TempSensor>,
    pub fans: Vec<FanInfo>,
    pub gpus: Vec<GpuLiveMetric>,
    pub top_processes: Vec<LiveProcess>,
}

fn friendly_gpu_name(io_class: &str, model: Option<&str>) -> String {
    if let Some(m) = model {
        let trimmed = m.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    let lower = io_class.to_ascii_lowercase();
    if lower.contains("amd") || lower.contains("radeon") {
        "AMD Radeon".to_string()
    } else if lower.contains("intel") {
        "Intel Integrated".to_string()
    } else if lower.contains("agx") || lower.contains("apple") {
        "Apple GPU".to_string()
    } else if lower.contains("nvidia") {
        "NVIDIA GPU".to_string()
    } else {
        io_class.to_string()
    }
}

fn extract_quoted_prop(line: &str, prop: &str) -> Option<String> {
    let needle = format!("\"{prop}\" = \"");
    let start = line.find(&needle)? + needle.len();
    let rest = &line[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

fn extract_model_prop(line: &str) -> Option<String> {
    if let Some(v) = extract_quoted_prop(line, "model") {
        return Some(v);
    }
    let needle = "\"model\" = <\"";
    let start = line.find(needle)? + needle.len();
    let rest = &line[start..];
    let end = rest.find("\">")?;
    Some(rest[..end].to_string())
}

fn extract_stat_u64(dict: &str, key: &str) -> Option<u64> {
    let pattern = format!("\"{key}\"=");
    let start = dict.find(&pattern)? + pattern.len();
    let rest = &dict[start..];
    let num_str: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    if num_str.is_empty() {
        return None;
    }
    num_str.parse::<u64>().ok()
}

fn extract_node_id(header: &str) -> Option<String> {
    let idx = header.find(" id 0x")?;
    let rest = &header[idx + 4..];
    let id: String = rest
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric())
        .collect();
    if id.is_empty() { None } else { Some(id) }
}

fn metric_richness(m: &GpuLiveMetric) -> usize {
    let mut score = 0;
    if let Some(u) = m.usage {
        score += 1 + usize::from(u > 0.0);
    }
    if let Some(t) = m.temp {
        score += 1 + usize::from(t > 0.0);
    }
    if let Some(v) = m.vram_used {
        score += 1 + usize::from(v > 0);
    }
    if let Some(v) = m.vram_total {
        score += 1 + usize::from(v > 0);
    }
    if let Some(c) = m.core_clock_mhz {
        score += 1 + usize::from(c > 0);
    }
    if let Some(c) = m.mem_clock_mhz {
        score += 1 + usize::from(c > 0);
    }
    if let Some(p) = m.power_w {
        score += 1 + usize::from(p > 0.0);
    }
    score
}

fn gpu_sort_key(io_class: &str) -> (u8, String) {
    let lower = io_class.to_ascii_lowercase();
    let rank = if lower.contains("intel") {
        0
    } else if lower.contains("agx") || lower.contains("apple") {
        1
    } else if lower.contains("amd") || lower.contains("radeon") {
        2
    } else {
        3
    };
    (rank, lower)
}

fn parse_gpu_block(header: &str, lines: &[&str]) -> Option<GpuLiveMetric> {
    let mut io_class: Option<String> = None;
    let mut model: Option<String> = None;
    let mut perf_dict: Option<&str> = None;

    for &line in lines {
        let trimmed = line.trim();
        if io_class.is_none() && trimmed.contains("\"IOClass\" = \"") {
            io_class = extract_quoted_prop(trimmed, "IOClass");
        }
        if model.is_none() && trimmed.contains("\"model\" = ") {
            model = extract_model_prop(trimmed);
        }
        if perf_dict.is_none() && trimmed.contains("\"PerformanceStatistics\" = {") {
            if let Some(s) = trimmed.find('{') {
                if let Some(e) = trimmed.rfind('}') {
                    if e > s {
                        perf_dict = Some(&trimmed[s..=e]);
                    }
                }
            }
        }
    }

    let io_class = io_class?;
    let id = extract_node_id(header).unwrap_or_else(|| io_class.clone());
    let name = friendly_gpu_name(&io_class, model.as_deref());

    let (usage, temp, vram_used, vram_total, core_clock_mhz, mem_clock_mhz, power_w) =
        if let Some(dict) = perf_dict {
            let usage_raw = extract_stat_u64(dict, "Device Utilization %")
                .filter(|&v| v > 0 || extract_stat_u64(dict, "GPU Activity(%)").unwrap_or(0) == 0)
                .or_else(|| extract_stat_u64(dict, "GPU Activity(%)"))
                .or_else(|| extract_stat_u64(dict, "Device Utilization % at cur p-state"))
                .or_else(|| extract_stat_u64(dict, "Renderer Utilization %"));
            let usage = usage_raw.map(|v| (v as f64).clamp(0.0, 100.0));

            let temp = extract_stat_u64(dict, "Temperature(C)")
                .map(|v| v as f64)
                .filter(|&v| v > 0.0 && v < 130.0);

            let vid_used = extract_stat_u64(dict, "inUseVidMemoryBytes").filter(|&v| v > 0);
            let vid_free = extract_stat_u64(dict, "vramFreeBytes");
            let gart_used = extract_stat_u64(dict, "gartUsedBytes").filter(|&v| v > 0);
            let sys_used = extract_stat_u64(dict, "In use system memory").filter(|&v| v > 0);
            let gart_total = extract_stat_u64(dict, "gartSizeBytes").filter(|&v| v > 0);

            let (vram_used, vram_total) = match (vid_used, vid_free) {
                (Some(used), Some(free)) => (Some(used), Some(used.saturating_add(free))),
                (Some(used), None) => (Some(used), gart_total),
                (None, _) => (sys_used.or(gart_used), gart_total),
            };

            let core_clock_mhz = extract_stat_u64(dict, "Core Clock(MHz)").filter(|&v| v > 0);
            let mem_clock_mhz = extract_stat_u64(dict, "Memory Clock(MHz)").filter(|&v| v > 0);
            let power_w = extract_stat_u64(dict, "Total Power(W)")
                .map(|v| v as f64)
                .filter(|&v| v > 0.0 && v < 500.0);

            (usage, temp, vram_used, vram_total, core_clock_mhz, mem_clock_mhz, power_w)
        } else {
            (None, None, None, None, None, None, None)
        };

    Some(GpuLiveMetric {
        id,
        io_class,
        name,
        usage,
        temp,
        vram_used,
        vram_total,
        core_clock_mhz,
        mem_clock_mhz,
        power_w,
    })
}

pub fn parse_ioreg_gpus(text: &str) -> Vec<GpuLiveMetric> {
    let mut blocks: Vec<(&str, Vec<&str>)> = Vec::new();
    let mut cur_header: Option<&str> = None;
    let mut cur_lines: Vec<&str> = Vec::new();

    for line in text.lines() {
        if line.starts_with("+-o ") {
            if let Some(h) = cur_header.take() {
                blocks.push((h, std::mem::take(&mut cur_lines)));
            }
            cur_header = Some(line);
        } else if cur_header.is_some() {
            cur_lines.push(line);
        }
    }
    if let Some(h) = cur_header {
        blocks.push((h, cur_lines));
    }

    let mut dedup: HashMap<String, GpuLiveMetric> = HashMap::new();
    for (header, lines) in blocks {
        if let Some(metric) = parse_gpu_block(header, &lines) {
            let key = metric.id.clone();
            match dedup.get(&key) {
                Some(existing) if metric_richness(existing) >= metric_richness(&metric) => {}
                _ => {
                    dedup.insert(key, metric);
                }
            }
        }
    }

    let mut out: Vec<GpuLiveMetric> = dedup.into_values().collect();
    out.sort_by_key(|g| gpu_sort_key(&g.io_class));
    out
}

pub fn parse_ps_processes(text: &str, limit: usize) -> Vec<LiveProcess> {
    let mut out = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.splitn(4, char::is_whitespace);
        let pid_s = match parts.next() {
            Some(s) => s,
            None => continue,
        };
        let rest_after_pid = match parts.next().and_then(|_| {
            trimmed
                .strip_prefix(pid_s)
                .map(str::trim_start)
        }) {
            Some(s) => s,
            None => continue,
        };

        let mut fields = rest_after_pid.split_whitespace();
        let cpu_s = match fields.next() {
            Some(s) => s,
            None => continue,
        };
        let rss_s = match fields.next() {
            Some(s) => s,
            None => continue,
        };

        let after_cpu = match rest_after_pid.strip_prefix(cpu_s).map(str::trim_start) {
            Some(s) => s,
            None => continue,
        };
        let comm_raw = match after_cpu.strip_prefix(rss_s).map(str::trim) {
            Some(s) if !s.is_empty() => s,
            _ => continue,
        };

        let pid = match pid_s.parse::<u32>() {
            Ok(v) => v,
            Err(_) => continue,
        };
        let cpu = cpu_s.parse::<f64>().unwrap_or(0.0);
        let rss_kb = rss_s.parse::<u64>().unwrap_or(0);
        let name = comm_raw.rsplit('/').next().unwrap_or(comm_raw).trim().to_string();
        if name == "ps" || name.is_empty() {
            continue;
        }

        out.push(LiveProcess {
            pid,
            name,
            cpu: (cpu * 10.0).round() / 10.0,
            memory_bytes: rss_kb.saturating_mul(1024),
        });
        if out.len() >= limit {
            break;
        }
    }
    out
}

#[tauri::command]
pub async fn live_metrics() -> Result<LiveMetrics, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let (temps, sensors, fans) = match Smc::new() {
            Ok(smc) => (smc.read_temps(), smc.read_sensors(), smc.read_fans()),
            Err(_) => (
                TempsInfo {
                    cpu_temp: None,
                    gpu_temp: None,
                },
                Vec::new(),
                Vec::new(),
            ),
        };

        let gpus = Command::new("/usr/sbin/ioreg")
            .args(["-r", "-c", "IOAccelerator", "-d", "2"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| parse_ioreg_gpus(&String::from_utf8_lossy(&o.stdout)))
            .unwrap_or_default();

        let top_processes = Command::new("/bin/ps")
            .args(["-Arcwwwxo", "pid=,pcpu=,rss=,comm="])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| parse_ps_processes(&String::from_utf8_lossy(&o.stdout), 14))
            .unwrap_or_default();

        Ok(LiveMetrics {
            temps,
            sensors,
            fans,
            gpus,
            top_processes,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_deduplicates_ioreg_gpus() {
        let sample = r#"
+-o AMDRadeonX6000_AMDNavi14GraphicsAccelerator  <class AMDRadeonX6000_AMDNavi14GraphicsAccelerator, id 0x100000720, registered>
  |   "PerformanceStatistics" = {"Device Utilization %"=0,"GPU Activity(%)"=0,"Temperature(C)"=0,"inUseVidMemoryBytes"=0,"vramFreeBytes"=0}
  |   "IOClass" = "AMDRadeonX6000_AMDNavi14GraphicsAccelerator"
+-o AMDRadeonX6000_AMDNavi14GraphicsAccelerator  <class AMDRadeonX6000_AMDNavi14GraphicsAccelerator, id 0x100000720, registered>
  |   "PerformanceStatisticsAccum" = {"Device Utilization %"=99}
  |   "PerformanceStatistics" = {"Device Utilization %"=0,"GPU Activity(%)"=18,"Temperature(C)"=66,"inUseVidMemoryBytes"=1496702976,"vramFreeBytes"=140320768,"Core Clock(MHz)"=419,"Memory Clock(MHz)"=878,"Total Power(W)"=11}
  |   "IOClass" = "AMDRadeonX6000_AMDNavi14GraphicsAccelerator"
+-o IntelAccelerator  <class IntelAccelerator, id 0x10000070b, registered>
  |   "PerformanceStatistics" = {"Device Utilization %"=7,"Device Utilization % at cur p-state"=9,"gartUsedBytes"=159821824,"gartSizeBytes"=7516192768}
  |   "IOClass" = "IntelAccelerator"
  |   "model" = <"Intel UHD Graphics 630">
"#;
        let gpus = parse_ioreg_gpus(sample);
        assert_eq!(gpus.len(), 2);

        let intel = &gpus[0];
        assert_eq!(intel.name, "Intel UHD Graphics 630");
        assert_eq!(intel.usage, Some(7.0));
        assert_eq!(intel.vram_used, Some(159821824));
        assert_eq!(intel.vram_total, Some(7516192768));

        let amd = &gpus[1];
        assert_eq!(amd.name, "AMD Radeon");
        assert_eq!(amd.usage, Some(18.0));
        assert_eq!(amd.temp, Some(66.0));
        assert_eq!(amd.core_clock_mhz, Some(419));
        assert_eq!(amd.mem_clock_mhz, Some(878));
        assert_eq!(amd.power_w, Some(11.0));
        assert_eq!(amd.vram_used, Some(1496702976));
        assert_eq!(amd.vram_total, Some(1496702976 + 140320768));
    }

    #[test]
    fn parses_ps_processes_with_spaces_and_paths() {
        let sample = "\
 2954  34.2 813604 /Applications/WhatsApp.app/Contents/MacOS/WhatsApp\n\
42935  12.1 415992 Antigravity Helper (Renderer)\n\
99999  10.0  1024 ps\n\
  162  12.7 233564 WindowServer\n";
        let procs = parse_ps_processes(sample, 14);
        assert_eq!(procs.len(), 3);
        assert_eq!(procs[0].pid, 2954);
        assert_eq!(procs[0].name, "WhatsApp");
        assert_eq!(procs[0].cpu, 34.2);
        assert_eq!(procs[0].memory_bytes, 813604 * 1024);
        assert_eq!(procs[1].name, "Antigravity Helper (Renderer)");
        assert_eq!(procs[2].name, "WindowServer");
    }
}
