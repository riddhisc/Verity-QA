// Recording and sign-in windows need a screen. A server without one (most hosting) cannot show them.
export const canOpenWindows = () => process.env.SITETESTER_HEADLESS_LOGIN === '1' || process.platform !== 'linux' || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY;
export const NO_WINDOWS = 'Recording and sign-in windows need a screen. They work on your own computer only.';
