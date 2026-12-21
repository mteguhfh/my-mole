use std::env;

use mole_gui_lib::smc_raw::{fcc, Smc};

const FAN_SLOTS: usize = 4;

fn k(i: usize, suffix: &str) -> u32 {
    fcc(&format!("F{i}{suffix}"))
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let cmd = args.get(1).map(String::as_str).unwrap_or("list");

    let smc = match Smc::new() {
        Ok(s) => s,
        Err(e) => {
            eprintln!("open failed: {e}");
            std::process::exit(2);
        }
    };

    match cmd {
        "raw" => {
            let k = fcc(args.get(2).map(String::as_str).unwrap_or("F0Ac"));
            match smc.read_raw(k) {
                Ok((dt, bytes)) => {
                    println!("type={} bytes={:?}", mole_gui_lib::smc_raw::type_name(dt), &bytes[..8]);
                    println!("f64={}", smc.read_f64(k).unwrap_or(-1.0));
                }
                Err(e) => println!("err {e}"),
            }
        }
        "list" => {
            let fans = smc.read_fans();
            match serde_json::to_string(&fans) {
                Ok(json) => println!("{json}"),
                Err(e) => {
                    eprintln!("serialize failed: {e}");
                    std::process::exit(4);
                }
            }
        }
        "temps" => {
            let temps = smc.read_temps();
            match serde_json::to_string(&temps) {
                Ok(json) => println!("{json}"),
                Err(e) => {
                    eprintln!("serialize failed: {e}");
                    std::process::exit(4);
                }
            }
        }
        "auto" => {
            for i in 0..FAN_SLOTS {
                if smc.read_f64(k(i, "Ac")).is_ok() {
                    if let Err(e) = smc.write_u8(k(i, "Md"), 0) {
                        eprintln!("fan{i} auto failed: {e}");
                        std::process::exit(3);
                    }
                }
            }
            println!("ok");
        }
        "max" => {
            for i in 0..FAN_SLOTS {
                let max = match smc.read_f64(k(i, "Mx")) {
                    Ok(v) => v,
                    Err(_) => continue,
                };
                if let Err(e) = smc.write_u8(k(i, "Md"), 1) {
                    eprintln!("fan{i} mode failed: {e}");
                    std::process::exit(3);
                }
                if let Err(e) = smc.write_f64(k(i, "Tg"), max) {
                    eprintln!("fan{i} target failed: {e}");
                    std::process::exit(3);
                }
            }
            println!("ok");
        }
        "cool" => {
            for i in 0..FAN_SLOTS {
                let (Ok(min), Ok(max)) = (smc.read_f64(k(i, "Mn")), smc.read_f64(k(i, "Mx"))) else {
                    continue;
                };
                let target = min + (max - min) * 0.5;
                if let Err(e) = smc.write_u8(k(i, "Md"), 1) {
                    eprintln!("fan{i} mode failed: {e}");
                    std::process::exit(3);
                }
                if let Err(e) = smc.write_f64(k(i, "Tg"), target) {
                    eprintln!("fan{i} target failed: {e}");
                    std::process::exit(3);
                }
            }
            println!("ok");
        }
        "set" => {
            let id: usize = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(0);
            let pct: f64 = args
                .get(3)
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(50.0)
                .clamp(0.0, 100.0);
            let min = smc.read_f64(k(id, "Mn")).unwrap_or(0.0);
            let max = smc.read_f64(k(id, "Mx")).unwrap_or(0.0);
            let target = min + (max - min) * (pct / 100.0);
            if let Err(e) = smc.write_u8(k(id, "Md"), 1) {
                eprintln!("mode failed: {e}");
                std::process::exit(3);
            }
            if let Err(e) = smc.write_f64(k(id, "Tg"), target) {
                eprintln!("target failed: {e}");
                std::process::exit(3);
            }
            println!("ok {}", target.round());
        }
        "set-all" => {
            let pct: f64 = args
                .get(2)
                .and_then(|s| s.parse::<f64>().ok())
                .unwrap_or(50.0)
                .clamp(0.0, 100.0);
            for i in 0..FAN_SLOTS {
                let (Ok(min), Ok(max)) = (smc.read_f64(k(i, "Mn")), smc.read_f64(k(i, "Mx"))) else {
                    continue;
                };
                let target = min + (max - min) * (pct / 100.0);
                if let Err(e) = smc.write_u8(k(i, "Md"), 1) {
                    eprintln!("fan{i} mode failed: {e}");
                    std::process::exit(3);
                }
                if let Err(e) = smc.write_f64(k(i, "Tg"), target) {
                    eprintln!("fan{i} target failed: {e}");
                    std::process::exit(3);
                }
            }
            println!("ok");
        }
        other => {
            eprintln!("unknown command: {other}");
            std::process::exit(1);
        }
    }
}
