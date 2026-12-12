//! Optional keyboard hook for two Windows-key features, both off by default:
//! - "Win key opens freedock Start": a Win press and release with no other key in between opens our
//!   Start menu instead of Windows'. Win+R, Win+E and every other shortcut pass through untouched.
//! - "Win+1-9 opens dock apps": Win+number opens or switches to the dock's Nth app.
//!
//! The hook (WH_KEYBOARD_LL) lives on its own thread and only while one of the two is on; turning both
//! off removes it. It never blocks: decisions are a few flag checks, and the actions run elsewhere.

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

/// What the hook asks the app to do.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Ask {
    Start,
    App(u8),
}

/// The Windows key state machine, kept apart from the hook so it can be tested.
#[derive(Debug, Default)]
pub struct Keys {
    win_down: bool,
    used: bool,
}

pub const VK_LWIN: u32 = 0x5B;
pub const VK_RWIN: u32 = 0x5C;

/// What to do with one key event: (swallow it, ask for an action, mask the Win release so Windows'
/// Start doesn't open).
pub fn step(
    k: &mut Keys,
    vk: u32,
    down: bool,
    lone_win: bool,
    numbers: bool,
) -> (bool, Option<Ask>, bool) {
    if vk == VK_LWIN || vk == VK_RWIN {
        if down {
            if !k.win_down {
                k.win_down = true;
                k.used = false;
            }
            return (false, None, false);
        }
        k.win_down = false;
        if !k.used && lone_win {
            return (false, Some(Ask::Start), true);
        }
        return (false, None, false);
    }
    if k.win_down {
        k.used = true;
        if numbers && (0x31..=0x39).contains(&vk) {
            return (true, down.then_some(Ask::App((vk - 0x30) as u8)), false);
        }
    }
    (false, None, false)
}

static LONE_WIN: AtomicBool = AtomicBool::new(false);
static NUMBERS: AtomicBool = AtomicBool::new(false);
/// The hook thread's id while it runs (0 = none).
static THREAD: AtomicU32 = AtomicU32::new(0);

/// Turn the features on or off, installing or removing the hook as needed.
pub fn apply(app: &tauri::AppHandle, lone_win: bool, numbers: bool) {
    LONE_WIN.store(lone_win, Ordering::SeqCst);
    NUMBERS.store(numbers, Ordering::SeqCst);
    #[cfg(windows)]
    win::ensure(app, lone_win || numbers);
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::sync::Mutex;
    use std::sync::OnceLock;
    use tauri::Manager;
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP as KEYBD_UP, SendInput,
        VIRTUAL_KEY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetMessageW, HC_ACTION, KBDLLHOOKSTRUCT, LLKHF_INJECTED,
        MSG, PostThreadMessageW, SetWindowsHookExW, UnhookWindowsHookEx, WH_KEYBOARD_LL,
        WM_KEYDOWN, WM_QUIT, WM_SYSKEYDOWN,
    };

    /// Windows has been told about the current Win press (a combination), so its release must pass.
    static WIN_SENT: AtomicBool = AtomicBool::new(false);
    /// Which Win key is being held back (0 = none).
    static WIN_VK: AtomicU32 = AtomicU32::new(0);

    static APP: OnceLock<tauri::AppHandle> = OnceLock::new();
    static KEYS: Mutex<Keys> = Mutex::new(Keys {
        win_down: false,
        used: false,
    });

    pub fn ensure(app: &tauri::AppHandle, on: bool) {
        let _ = APP.set(app.clone());
        let running = THREAD.load(Ordering::SeqCst);
        if on && running == 0 {
            std::thread::spawn(run);
        } else if !on && running != 0 {
            unsafe {
                let _ = PostThreadMessageW(running, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
    }

    fn run() {
        unsafe {
            let Ok(hook) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(proc), None, 0) else {
                return;
            };
            THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                DispatchMessageW(&msg);
            }
            let _ = UnhookWindowsHookEx(hook);
            THREAD.store(0, Ordering::SeqCst);
        }
    }

    /// Press these keys in order (all injected, so this hook ignores them).
    fn send_down(vks: &[u32]) {
        let ins: Vec<INPUT> = vks
            .iter()
            .map(|&vk| INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(vk as u16),
                        dwFlags: Default::default(),
                        ..Default::default()
                    },
                },
            })
            .collect();
        unsafe {
            SendInput(&ins, size_of::<INPUT>() as i32);
        }
    }

    /// Newest guard wins; older ones stop.
    static GUARD_GEN: AtomicU32 = AtomicU32::new(0);

    /// Windows' own Search/Start can still surface next to ours: a Win press made while our Start
    /// is up doesn't always reach this hook. Watch while our Start is open. If Search takes the
    /// foreground, close it (Escape), then finish what the press meant: a press soon after opening
    /// is the same press (keep ours open), a later one is the toggle (close ours).
    fn guard_search(app: tauri::AppHandle) {
        use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow};
        let my_gen = GUARD_GEN.fetch_add(1, Ordering::SeqCst) + 1;
        std::thread::spawn(move || {
            let opened = std::time::Instant::now();
            let mut quiet = 0;
            while GUARD_GEN.load(Ordering::SeqCst) == my_gen && opened.elapsed().as_secs() < 120 {
                std::thread::sleep(std::time::Duration::from_millis(3));
                let open_now = crate::popup::state().is_some_and(|m| m.mode == "start");
                if !open_now {
                    quiet += 1;
                    if quiet > 40 {
                        return;
                    }
                } else {
                    quiet = 0;
                }
                let mut buf = [0u16; 64];
                let n = unsafe { GetClassNameW(GetForegroundWindow(), &mut buf) } as usize;
                if String::from_utf16_lossy(&buf[..n]) != "Windows.UI.Core.CoreWindow" {
                    continue;
                }
                let esc = |flags| INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VIRTUAL_KEY(0x1B),
                            dwFlags: flags,
                            ..Default::default()
                        },
                    },
                };
                unsafe {
                    SendInput(
                        &[esc(Default::default()), esc(KEYBD_UP)],
                        size_of::<INPUT>() as i32,
                    );
                }
                let toggle_off = open_now && opened.elapsed().as_millis() > 450;
                std::thread::sleep(std::time::Duration::from_millis(60));
                let a = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if toggle_off {
                        crate::popup::hide(&a);
                    } else {
                        crate::popup::open(&a, "start", String::new(), None);
                    }
                });
                return;
            }
        });
    }

    unsafe extern "system" fn proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if code == HC_ACTION as i32 {
            let k = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
            if k.flags.0 & LLKHF_INJECTED.0 == 0 {
                let down = wparam.0 as u32 == WM_KEYDOWN || wparam.0 as u32 == WM_SYSKEYDOWN;
                let mut keys = KEYS.lock().unwrap_or_else(|e| e.into_inner());
                let lone = LONE_WIN.load(Ordering::Relaxed);
                let is_win = k.vkCode == VK_LWIN || k.vkCode == VK_RWIN;
                let sent = WIN_SENT.load(Ordering::SeqCst);
                // Win+L (or anything else that switches to the secure desktop) lets go of Win where
                // this hook can't see it. Once Windows has been told about the Win press (WIN_SENT),
                // check the real key state before treating a key as Win+key.
                if sent && keys.win_down && down && !is_win {
                    let held =
                        |vk: u32| unsafe { GetAsyncKeyState(vk as i32) } as u16 & 0x8000 != 0;
                    if !held(VK_LWIN) && !held(VK_RWIN) {
                        *keys = Keys::default();
                        WIN_SENT.store(false, Ordering::SeqCst);
                    }
                }
                let sent = WIN_SENT.load(Ordering::SeqCst);
                let (swallow, ask, _masked) = step(
                    &mut keys,
                    k.vkCode,
                    down,
                    lone,
                    NUMBERS.load(Ordering::Relaxed),
                );
                if let (Some(ask), Some(app)) = (ask, APP.get()) {
                    let a = app.clone();
                    let _ = app.run_on_main_thread(move || match ask {
                        Ask::Start => {
                            crate::popup::toggle(&a, "start", String::new(), None);
                            if crate::popup::state().is_some_and(|m| m.mode == "start") {
                                guard_search(a.clone());
                            }
                        }
                        Ask::App(n) => crate::app_number(&a, n as usize),
                    });
                }
                if swallow {
                    return LRESULT(1);
                }
                if lone {
                    // Windows never sees a lone Win press, so its own Start can't open (masking the
                    // release with another key proved unreliable). Win is held back until another key
                    // joins it; then Win and that key are sent together, as if typed that way.
                    if is_win {
                        if !sent {
                            if !down {
                                WIN_VK.store(0, Ordering::SeqCst);
                            } else {
                                WIN_VK.store(k.vkCode, Ordering::SeqCst);
                            }
                            return LRESULT(1);
                        }
                        if !down {
                            WIN_SENT.store(false, Ordering::SeqCst);
                        }
                    } else if down && keys.win_down && !sent {
                        let win = WIN_VK.load(Ordering::SeqCst);
                        if win != 0 {
                            WIN_SENT.store(true, Ordering::SeqCst);
                            send_down(&[win, k.vkCode]);
                            return LRESULT(1);
                        }
                    }
                }
            }
        }
        unsafe { CallNextHookEx(None, code, wparam, lparam) }
    }

    #[allow(dead_code)]
    fn _uses(app: &tauri::AppHandle) {
        let _ = app.get_webview_window("dock");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lone_win_opens_start_and_combos_pass() {
        let mut k = Keys::default();
        assert_eq!(
            step(&mut k, VK_LWIN, true, true, false),
            (false, None, false)
        );
        assert_eq!(
            step(&mut k, VK_LWIN, false, true, false),
            (false, Some(Ask::Start), true)
        );
        // Win+R: R passes through, and the release doesn't open our Start.
        step(&mut k, VK_LWIN, true, true, false);
        assert_eq!(step(&mut k, 0x52, true, true, false), (false, None, false));
        assert_eq!(
            step(&mut k, VK_LWIN, false, true, false),
            (false, None, false)
        );
        // Off: a lone Win is left to Windows.
        step(&mut k, VK_LWIN, true, false, false);
        assert_eq!(
            step(&mut k, VK_LWIN, false, false, false),
            (false, None, false)
        );
    }

    #[test]
    fn win_numbers_open_dock_apps() {
        let mut k = Keys::default();
        step(&mut k, VK_LWIN, true, false, true);
        assert_eq!(
            step(&mut k, 0x33, true, false, true),
            (true, Some(Ask::App(3)), false)
        );
        assert_eq!(
            step(&mut k, 0x33, false, false, true),
            (true, None, false),
            "the release is swallowed too"
        );
        step(&mut k, VK_LWIN, false, false, true);
        assert_eq!(
            step(&mut k, 0x33, true, false, true),
            (false, None, false),
            "plain 3 types a 3"
        );
    }
}
