#![allow(non_camel_case_types, non_snake_case, non_upper_case_globals)]

use std::ffi::c_void;
use std::sync::Mutex;

type kern_return_t = i32;
type mach_port_t = *mut c_void;
type io_object_t = mach_port_t;
type io_connect_t = io_object_t;
type io_service_t = io_object_t;

unsafe extern "C" {
    fn mach_task_self() -> mach_port_t;
}

#[link(name = "IOKit", kind = "framework")]
unsafe extern "C" {
    fn IOServiceMatching(name: *const u8) -> *mut c_void;
    fn IOServiceGetMatchingService(master: mach_port_t, matching: *const c_void) -> io_service_t;
    fn IOObjectRelease(object: io_object_t) -> kern_return_t;
    fn IOServiceOpen(
        service: io_service_t,
        owning: mach_port_t,
        kind: u32,
        connect: *mut io_connect_t,
    ) -> kern_return_t;
    fn IOServiceClose(connect: io_connect_t) -> kern_return_t;
    fn IOConnectCallStructMethod(
        conn: mach_port_t,
        selector: u32,
        input: *const c_void,
        input_cnt: usize,
        output: *mut c_void,
        output_cnt: *mut usize,
    ) -> kern_return_t;
}

const KERN_SUCCESS: kern_return_t = 0;
const kIOReturnNotPrivileged: kern_return_t = 0xe00002c1u32 as i32;
const KIO_MASTER_PORT_DEFAULT: mach_port_t = std::ptr::null_mut();

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct SMCVersion {
    major: u8,
    minor: u8,
    build: u8,
    reserved: u8,
    release: u16,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct SMCPLimitData {
    version: u16,
    length: u16,
    cpu_plimit: u32,
    gpu_plimit: u32,
    mem_plimit: u32,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct SMCKeyInfoData {
    data_size: u32,
    data_type: u32,
    data_attributes: u8,
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct SMCParam {
    key: u32,
    vers: SMCVersion,
    p_limit_data: SMCPLimitData,
    key_info: SMCKeyInfoData,
    result: u8,
    status: u8,
    selector: u8,
    data32: u32,
    bytes: [u8; 32],
}

pub fn fcc(s: &str) -> u32 {
    let b = s.as_bytes();
    ((b[0] as u32) << 24) | ((b[1] as u32) << 16) | ((b[2] as u32) << 8) | (b[3] as u32)
}

fn fcc_str(v: u32) -> String {
    let bytes = [
        (v >> 24) as u8,
        (v >> 16) as u8,
        (v >> 8) as u8,
        v as u8,
    ];
    String::from_utf8_lossy(&bytes).to_string()
}

pub struct Smc {
    conn: Mutex<io_connect_t>,
}

impl Drop for Smc {
    fn drop(&mut self) {
        let conn = self.conn.lock().unwrap_or_else(|e| e.into_inner());
        if !conn.is_null() {
            unsafe {
                IOServiceClose(*conn);
            }
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct FanInfo {
    pub id: usize,
    pub actual: i64,
    pub target: i64,
    pub min: i64,
    pub max: i64,
    pub mode: u8,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct TempsInfo {
    pub cpu_temp: Option<f64>,
    pub gpu_temp: Option<f64>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct TempSensor {
    pub key: String,
    pub label: String,
    pub group: String,
    pub celsius: f64,
}

#[derive(Debug)]
pub enum SmcError {
    Open,
    NotPrivileged,
    KeyNotFound,
    Other(i32, u8),
}

impl std::fmt::Display for SmcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SmcError::Open => write!(f, "driver not found or failed to open"),
            SmcError::NotPrivileged => write!(f, "not privileged (needs root)"),
            SmcError::KeyNotFound => write!(f, "key not found"),
            SmcError::Other(r, s) => write!(f, "smc error io={r:#x} smc={s}"),
        }
    }
}

impl Smc {
    pub fn new() -> Result<Smc, SmcError> {
        let mut conn: io_connect_t = std::ptr::null_mut();
        unsafe {
            let device = IOServiceGetMatchingService(
                KIO_MASTER_PORT_DEFAULT,
                IOServiceMatching(b"AppleSMC\0" as *const u8),
            );
            if device.is_null() {
                return Err(SmcError::Open);
            }
            let res = IOServiceOpen(device, mach_task_self(), 0, &mut conn);
            IOObjectRelease(device);
            if res != KERN_SUCCESS {
                return Err(SmcError::Open);
            }
        }
        Ok(Smc {
            conn: Mutex::new(conn),
        })
    }

    fn call(&self, input: &SMCParam) -> Result<SMCParam, SmcError> {
        let mut output = SMCParam::default();
        let mut out_size = std::mem::size_of::<SMCParam>();
        let conn = self.conn.lock().unwrap();
        let res = unsafe {
            IOConnectCallStructMethod(
                *conn,
                2,
                input as *const _ as *const c_void,
                std::mem::size_of::<SMCParam>(),
                &mut output as *mut _ as *mut c_void,
                &mut out_size,
            )
        };
        match (res, output.result) {
            (KERN_SUCCESS, 0) => Ok(output),
            (KERN_SUCCESS, 132) => Err(SmcError::KeyNotFound),
            (r, _) if r == kIOReturnNotPrivileged => Err(SmcError::NotPrivileged),
            (r, s) => Err(SmcError::Other(r, s)),
        }
    }

    fn key_info(&self, key: u32) -> Result<SMCKeyInfoData, SmcError> {
        let mut input = SMCParam::default();
        input.key = key;
        input.selector = 9;
        let out = self.call(&input)?;
        Ok(out.key_info)
    }

    pub fn read_raw(&self, key: u32) -> Result<(u32, [u8; 32]), SmcError> {
        let info = self.key_info(key)?;
        let mut input = SMCParam::default();
        input.key = key;
        input.key_info.data_size = info.data_size;
        input.selector = 5;
        let out = self.call(&input)?;
        Ok((info.data_type, out.bytes))
    }

    pub fn write_raw(&self, key: u32, data_type: u32, size: u32, bytes: [u8; 32]) -> Result<(), SmcError> {
        let mut input = SMCParam::default();
        input.key = key;
        input.key_info.data_size = size;
        input.key_info.data_type = data_type;
        input.selector = 6;
        input.bytes = bytes;
        self.call(&input)?;
        Ok(())
    }

    pub fn read_f64(&self, key: u32) -> Result<f64, SmcError> {
        let (dt, b) = self.read_raw(key)?;
        Ok(decode_f64(dt, &b))
    }

    pub fn read_u8(&self, key: u32) -> Result<u8, SmcError> {
        let (_, b) = self.read_raw(key)?;
        Ok(b[0])
    }

    pub fn write_f64(&self, key: u32, value: f64) -> Result<(), SmcError> {
        let info = self.key_info(key)?;
        let bytes = encode_f64(info.data_type, value);
        self.write_raw(key, info.data_type, info.data_size, bytes)
    }

    pub fn write_u8(&self, key: u32, value: u8) -> Result<(), SmcError> {
        let info = self.key_info(key)?;
        let mut bytes = [0u8; 32];
        bytes[0] = value;
        self.write_raw(key, info.data_type, info.data_size, bytes)
    }

    pub fn read_fans(&self) -> Vec<FanInfo> {
        let mut fans = Vec::new();
        for i in 0..4 {
            let ac_key = fcc(&format!("F{i}Ac"));
            let actual = match self.read_f64(ac_key) {
                Ok(v) => v.round() as i64,
                Err(_) => continue,
            };
            let target = self
                .read_f64(fcc(&format!("F{i}Tg")))
                .map(|v| v.round() as i64)
                .unwrap_or(0);
            let min = self
                .read_f64(fcc(&format!("F{i}Mn")))
                .map(|v| v.round() as i64)
                .unwrap_or(0);
            let max = self
                .read_f64(fcc(&format!("F{i}Mx")))
                .map(|v| v.round() as i64)
                .unwrap_or(0);
            let mode = self.read_u8(fcc(&format!("F{i}Md"))).unwrap_or(255);
            fans.push(FanInfo {
                id: i,
                actual,
                target,
                min,
                max,
                mode,
            });
        }
        fans
    }

    pub fn read_temps(&self) -> TempsInfo {
        let read_first = |keys: &[&str]| -> Option<f64> {
            for key in keys {
                if key.len() != 4 {
                    continue;
                }
                if let Ok(v) = self.read_f64(fcc(key)) {
                    if v.is_finite() && v > 0.0 && v < 150.0 {
                        return Some((v * 10.0).round() / 10.0);
                    }
                }
            }
            None
        };
        let cpu_temp = read_first(&["TC0F", "TC0E", "TCXC", "TC0P", "TC1C", "Tp09", "Tp0T"]);
        let gpu_temp = read_first(&["TGDD", "TG0P", "TG1P", "TCGC", "Tg05", "Tg0D"]);
        TempsInfo { cpu_temp, gpu_temp }
    }

    pub fn read_sensors(&self) -> Vec<TempSensor> {
        const SPECS: &[(&str, &str, &str)] = &[
            ("TC0E", "CPU Core E", "cpu"),
            ("TC0F", "CPU Core F", "cpu"),
            ("TCXC", "CPU PECI", "cpu"),
            ("TC0P", "CPU Proximity", "cpu"),
            ("TC1C", "CPU Die Core 1", "cpu"),
            ("Tp09", "CPU Performance", "cpu"),
            ("Tp0T", "CPU Efficiency", "cpu"),
            ("TGDD", "GPU Die", "gpu"),
            ("TG0P", "GPU Proximity", "gpu"),
            ("TCGC", "GPU Terintegrasi", "gpu"),
            ("Tg05", "GPU Core", "gpu"),
            ("Tg0D", "GPU Die (AS)", "gpu"),
            ("Tm0P", "Mainboard", "system"),
            ("TW0P", "Modul Wi-Fi", "system"),
            ("Ts0S", "Memori / Chassis", "system"),
            ("Ts0P", "Palm Rest", "system"),
            ("TB0T", "Baterai", "system"),
        ];
        let mut out = Vec::new();
        for &(key, label, group) in SPECS {
            if let Ok(v) = self.read_f64(fcc(key)) {
                if v.is_finite() && v > 5.0 && v < 130.0 {
                    out.push(TempSensor {
                        key: key.to_string(),
                        label: label.to_string(),
                        group: group.to_string(),
                        celsius: (v * 10.0).round() / 10.0,
                    });
                }
            }
        }
        out
    }
}

pub fn type_name(dt: u32) -> String {
    fcc_str(dt)
}

fn decode_f64(dt: u32, b: &[u8; 32]) -> f64 {
    match fcc_str(dt).as_str() {
        "flt " => f32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64,
        "fpe2" => u16::from_le_bytes([b[0], b[1]]) as f64 / 4.0,
        "sp78" => i16::from_be_bytes([b[0], b[1]]) as f64 / 256.0,
        "ui8 " => b[0] as f64,
        "ui16" => u16::from_le_bytes([b[0], b[1]]) as f64,
        "ui32" => u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64,
        "si8 " => b[0] as i8 as f64,
        "si16" => i16::from_le_bytes([b[0], b[1]]) as f64,
        _ => f32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f64,
    }
}

fn encode_f64(dt: u32, v: f64) -> [u8; 32] {
    let mut out = [0u8; 32];
    match fcc_str(dt).as_str() {
        "flt " => out[..4].copy_from_slice(&(v as f32).to_le_bytes()),
        "fpe2" => out[..2].copy_from_slice(&((v * 4.0) as u16).to_le_bytes()),
        "sp78" => out[..2].copy_from_slice(&((v * 256.0) as i16).to_be_bytes()),
        "ui8 " => out[0] = v as u8,
        "ui16" => out[..2].copy_from_slice(&(v as u16).to_le_bytes()),
        "si16" => out[..2].copy_from_slice(&(v as i16).to_le_bytes()),
        _ => out[..4].copy_from_slice(&(v as f32).to_le_bytes()),
    }
    out
}
