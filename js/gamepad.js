// Universal Joystick, Gamepad, Racing Wheel, Flight Stick & Virtual Joystick Engine
// Zero top-level window/document access so pure helpers can be directly unit-tested in Node.

const STORAGE_SETTINGS_KEY = 'zv_ctrl_v1_settings';
const STORAGE_PROFILE_PREFIX = 'zv_ctrl_v2_profile_';

export const ACTION_DEFS = [
  { key: 'steer',       label: 'Steer Axis',        bipolar: true,  group: 'Drive' },
  { key: 'steerLeft',   label: 'Steer Left (Btn)',  bipolar: false, group: 'Drive' },
  { key: 'steerRight',  label: 'Steer Right (Btn)', bipolar: false, group: 'Drive' },
  { key: 'throttle',    label: 'Throttle / Gas',    bipolar: false, group: 'Drive' },
  { key: 'brake',       label: 'Brake / Reverse',   bipolar: false, group: 'Drive' },
  { key: 'handbrake',   label: 'Handbrake / Drift', bipolar: false, group: 'Drive' },
  { key: 'nos',         label: 'Nitrous Boost',     bipolar: false, group: 'Drive' },
  { key: 'shiftUp',     label: 'Shift Up (MT)',     bipolar: false, group: 'Gearbox' },
  { key: 'shiftDown',   label: 'Shift Down (MT)',   bipolar: false, group: 'Gearbox' },
  { key: 'neutral',     label: 'Neutral Gear (N)',  bipolar: false, group: 'Gearbox' },
  { key: 'toggleTrans', label: 'Toggle AT / MT',    bipolar: false, group: 'Gearbox' },
  { key: 'camera',      label: 'Cycle Camera',      bipolar: false, group: 'View & UI' },
  { key: 'mirrors',     label: 'Toggle Mirrors',    bipolar: false, group: 'View & UI' },
  { key: 'showroom',    label: 'Open Showroom',     bipolar: false, group: 'View & UI' },
  { key: 'pause',       label: 'Pause / Resume',    bipolar: false, group: 'View & UI' },
  { key: 'lookX',       label: 'Camera / Spin X',   bipolar: true,  group: 'View & UI' },
  { key: 'lookY',       label: 'Camera Pitch Y',    bipolar: true,  group: 'View & UI' }
];

export const PRESET_DEFS = [
  { key: 'standard',    label: 'Standard Pad' },
  { key: 'dualstick',   label: 'Dual-Stick GT' },
  { key: 'flightstick', label: 'Flight Stick' },
  { key: 'wheel',       label: 'Racing Wheel' },
  { key: 'directinput', label: 'Generic USB' }
];

const WHEEL_REGEX = /wheel|g25|g27|g29|g920|g923|driving force|t150|t248|t300|t500|tgt|t-gt|tx racing|ts-pc|ts-xw|fanatec|csl dd|clubsport|podium|moza|simagic|simucube|hori.*apex|logitech.*momo|pxn/i;
const FLIGHT_REGEX = /flight|hotas|t\.16000|t\.flight|x52|x55|x56|warthog|gladiator|vkb|virpil|extreme 3d|attack 3|wingman|sidewinder|saitek|ch fighter|cyborg|logitech.*3d|thrustmaster.*t\./i;
const TWIN_PS_REGEX = /twin usb|vendor:\s*0810|0810-0001|0810:0001|ps\(r\)\s*gamepad|dual usb/i;
const PS_REGEX = /dualsense|dualshock|playstation|ps3|ps4|ps5|054c|wireless controller/i;
const NINTENDO_REGEX = /nintendo|pro controller|joy-con|switch|057e/i;
const XBOX_REGEX = /xbox|xinput|x-box|045e/i;

function clamp(v, lo, hi) {
  return v < lo ? lo : (v > hi ? hi : v);
}

/**
 * Normalizes a gamepad.id string into a stable lowercase localStorage key.
 */
export function normalizeGamepadKey(id) {
  const s = String(id || 'unknown_controller')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (s || 'unknown_controller').slice(0, 96);
}

/**
 * Detects controller family and returns friendly short name + button labels.
 */
export function detectControllerFamily(gp) {
  const id = String((gp && gp.id) || '');
  const isStandard = !!(gp && gp.mapping === 'standard');

  let family = 'generic';
  let shortName = 'USB Controller';

  if (WHEEL_REGEX.test(id)) {
    family = 'wheel';
    shortName = 'Racing Wheel';
  } else if (FLIGHT_REGEX.test(id)) {
    family = 'flightstick';
    shortName = 'Flight Stick';
  } else if (XBOX_REGEX.test(id)) {
    family = 'xbox';
    shortName = 'Xbox Pad';
  } else if (NINTENDO_REGEX.test(id)) {
    family = 'nintendo';
    shortName = 'Nintendo Pad';
  } else if (PS_REGEX.test(id)) {
    family = 'playstation';
    shortName = /dualsense/i.test(id) ? 'DualSense' : (/dualshock/i.test(id) ? 'DualShock' : 'PlayStation Pad');
  } else if (TWIN_PS_REGEX.test(id)) {
    family = 'directinput_ps';
    shortName = 'USB Gamepad';
  } else if (isStandard) {
    family = 'generic';
    shortName = 'Gamepad';
  }

  let buttonLabels;
  if (family === 'playstation') {
    buttonLabels = ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Share', 'Options', 'L3', 'R3', 'D-Up', 'D-Down', 'D-Left', 'D-Right', 'PS', 'Touch'];
  } else if (family === 'directinput_ps') {
    buttonLabels = ['△ (B0)', '○ (B1)', '✕ (B2)', '□ (B3)', 'L2 (B4)', 'R2 (B5)', 'L1 (B6)', 'R1 (B7)', 'Select', 'Start', 'L3', 'R3'];
  } else if (family === 'nintendo') {
    buttonLabels = ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '-', '+', 'L3', 'R3', 'D-Up', 'D-Down', 'D-Left', 'D-Right', 'Home', 'Cap'];
  } else if (family === 'xbox') {
    buttonLabels = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'LS', 'RS', 'D-Up', 'D-Down', 'D-Left', 'D-Right', 'Xbox'];
  } else if (family === 'wheel') {
    buttonLabels = ['Btn 0', 'Btn 1', 'Btn 2', 'Btn 3', 'L-Paddle', 'R-Paddle', 'Btn 6', 'Btn 7', 'Select', 'Start', 'L3', 'R3', 'D-Up', 'D-Down', 'D-Left', 'D-Right'];
  } else if (family === 'flightstick') {
    buttonLabels = ['Trigger', 'Btn 1', 'Btn 2', 'Btn 3', 'Btn 4', 'Btn 5', 'Btn 6', 'Btn 7', 'Btn 8', 'Btn 9', 'Btn 10', 'Btn 11'];
  } else {
    buttonLabels = isStandard
      ? ['A / 0', 'B / 1', 'X / 2', 'Y / 3', 'LB / 4', 'RB / 5', 'LT / 6', 'RT / 7', 'Back', 'Start', 'L3', 'R3', 'D-Up', 'D-Down', 'D-Left', 'D-Right']
      : [];
  }

  return { family, shortName, buttonLabels };
}

/**
 * Decodes Chrome/Windows DirectInput POV Hat axis values (-1.0..+1.0, >1.15 neutral)
 * into 8-way boolean flags { up, down, left, right }.
 */
export function decodeHatAxis(val) {
  if (typeof val !== 'number' || !Number.isFinite(val) || Math.abs(val) > 1.15) {
    return { up: false, down: false, left: false, right: false };
  }
  return {
    up:    (val >= -1.08 && val <= -0.60) || (val >= 0.88 && val <= 1.08),
    right: (val >= -0.82 && val <= -0.05),
    down:  (val >= -0.25 && val <= 0.54),
    left:  (val >= 0.32 && val <= 1.08)
  };
}

/**
 * Shapes a bipolar analog axis [-1, 1] with deadzone, exponential linearity curve, and sensitivity.
 */
export function shapeAxis(raw, deadzone = 0.12, linearity = 1.0, sensitivity = 1.0) {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  const dz = clamp(deadzone, 0, 0.45);
  const abs = Math.abs(raw);
  if (abs <= dz) return 0;
  const norm = clamp((abs - dz) / Math.max(0.001, 1 - dz), 0, 1);
  const curved = Math.pow(norm, Math.max(0.4, linearity));
  return clamp(Math.sign(raw) * curved * sensitivity, -1, 1);
}

/**
 * Shapes a unipolar trigger / pedal axis [0, 1] with deadzone.
 */
export function shapeTrigger(raw01, deadzone = 0.04) {
  if (typeof raw01 !== 'number' || !Number.isFinite(raw01)) return 0;
  const dz = clamp(deadzone, 0, 0.4);
  if (raw01 <= dz) return 0;
  return clamp((raw01 - dz) / Math.max(0.001, 1 - dz), 0, 1);
}

/**
 * Reads a single binding descriptor against a Gamepad snapshot and optional restAxes array.
 * Always returns a number: [-1..1] for axis-bipolar, [0..1] for everything else.
 */
export function readBindingValue(binding, gp, restAxes = []) {
  if (!binding || !gp) return 0;

  if (binding.type === 'button') {
    const btn = gp.buttons && gp.buttons[binding.index];
    if (!btn) return 0;
    if (typeof btn.value === 'number' && Number.isFinite(btn.value)) {
      return clamp(btn.value, 0, 1);
    }
    return btn.pressed ? 1 : 0;
  }

  const axes = gp.axes;
  if (!axes || typeof axes[binding.index] !== 'number' || !Number.isFinite(axes[binding.index])) {
    return 0;
  }
  const raw = axes[binding.index];
  const rest = (restAxes && typeof restAxes[binding.index] === 'number' && Number.isFinite(restAxes[binding.index]))
    ? restAxes[binding.index]
    : 0;

  if (binding.type === 'axis-bipolar') {
    const centered = Math.abs(rest) < 0.35 ? (raw - rest) : raw;
    const clamped = clamp(centered, -1, 1);
    return binding.invert ? -clamped : clamped;
  }

  if (binding.type === 'axis-neg') {
    const centered = Math.abs(rest) < 0.35 ? (raw - rest) : raw;
    return clamp(Math.max(0, -centered), 0, 1);
  }

  if (binding.type === 'axis-pos') {
    const centered = Math.abs(rest) < 0.35 ? (raw - rest) : raw;
    return clamp(Math.max(0, centered), 0, 1);
  }

  if (binding.type === 'axis-from-pos1') {
    return clamp((1 - raw) / 2, 0, 1);
  }

  if (binding.type === 'axis-from-neg1') {
    return clamp((raw + 1) / 2, 0, 1);
  }

  if (binding.type === 'hat') {
    const hat = decodeHatAxis(raw);
    return hat[binding.dir] ? 1 : 0;
  }

  return 0;
}

function emptyBindings() {
  const b = {};
  for (const def of ACTION_DEFS) b[def.key] = [];
  return b;
}

function detectEdgeAxes(axes) {
  const pos1 = [];
  const neg1 = [];
  for (let i = 1; i < (axes ? axes.length : 0); i++) {
    const v = axes[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (i === 9 && Math.abs(v) > 1.15) continue; // Chrome DirectInput hat neutral
    if (v > 0.75 && v <= 1.12) pos1.push(i);
    else if (v < -0.75 && v >= -1.12) neg1.push(i);
  }
  return { pos1, neg1 };
}

/**
 * Builds a complete default profile for any of the 5 supported controller presets.
 */
export function buildPresetProfile(presetKey, gp = null, restAxes = null) {
  const axes = restAxes && restAxes.length
    ? restAxes
    : (gp && gp.axes ? Array.from(gp.axes) : []);
  const btnCount = gp && gp.buttons ? gp.buttons.length : 16;
  const id = String((gp && gp.id) || '');
  const b = emptyBindings();

  if (presetKey === 'dualstick') {
    b.steer = [{ type: 'axis-bipolar', index: 0, invert: false }];
    b.steerLeft = [{ type: 'button', index: 14 }];
    b.steerRight = [{ type: 'button', index: 15 }];
    b.throttle = [
      { type: 'axis-neg', index: 3 },
      { type: 'button', index: 7 }
    ];
    b.brake = [
      { type: 'axis-pos', index: 3 },
      { type: 'button', index: 6 }
    ];
    b.nos = [{ type: 'button', index: 0 }];
    b.handbrake = [{ type: 'button', index: 1 }];
    b.shiftDown = [{ type: 'button', index: 4 }];
    b.shiftUp = [{ type: 'button', index: 5 }];
    b.neutral = [{ type: 'button', index: 13 }];
    b.toggleTrans = [{ type: 'button', index: 2 }];
    b.camera = [{ type: 'button', index: 3 }];
    b.mirrors = [{ type: 'button', index: 12 }];
    b.showroom = [{ type: 'button', index: 8 }];
    b.pause = [{ type: 'button', index: 9 }];
    return {
      preset: 'dualstick',
      settings: { deadzone: 0.12, linearity: 1.45, sensitivity: 1.0, invertSteer: false },
      bindings: b
    };
  }

  if (presetKey === 'flightstick') {
    b.steer = [{ type: 'axis-bipolar', index: 0, invert: false }];
    if (axes.length > 9 || btnCount < 14) {
      b.steerLeft = [{ type: 'hat', index: 9, dir: 'left' }];
      b.steerRight = [{ type: 'hat', index: 9, dir: 'right' }];
      b.mirrors = [{ type: 'hat', index: 9, dir: 'up' }];
      b.neutral = [{ type: 'hat', index: 9, dir: 'down' }];
    }
    b.throttle = [{ type: 'axis-neg', index: 1 }];
    b.brake = [{ type: 'axis-pos', index: 1 }];
    b.nos = [{ type: 'button', index: 0 }];
    b.handbrake = [{ type: 'button', index: 1 }];
    b.shiftDown = [{ type: 'button', index: 2 }];
    b.shiftUp = [{ type: 'button', index: 3 }];
    b.camera = [{ type: 'button', index: 4 }];
    b.toggleTrans = [{ type: 'button', index: 5 }];
    if (b.mirrors.length === 0) b.mirrors = [{ type: 'button', index: 6 }];
    else b.mirrors.push({ type: 'button', index: 6 });
    b.showroom = [{ type: 'button', index: 7 }];
    b.pause = [{ type: 'button', index: 8 }];
    if (axes.length > 5) {
      b.lookX = [{ type: 'axis-bipolar', index: 5, invert: false }];
    }
    return {
      preset: 'flightstick',
      settings: { deadzone: 0.10, linearity: 1.30, sensitivity: 1.0, invertSteer: false },
      bindings: b
    };
  }

  if (presetKey === 'wheel') {
    b.steer = [{ type: 'axis-bipolar', index: 0, invert: false }];
    const isLogitechG = /g29|g920|g923|driving force/i.test(id);
    const edge = detectEdgeAxes(axes);

    if (isLogitechG && axes.length >= 3) {
      // Logitech G29/G920/G923 Chrome/Windows: axis 2 = gas (+1..-1), axis 5 or 1 = brake (+1..-1)
      const gasType = axes[2] < -0.5 ? 'axis-from-neg1' : 'axis-from-pos1';
      b.throttle = [{ type: gasType, index: 2 }];
      const brakeIdx = (axes.length > 5 && Math.abs(axes[5]) > 0.5) ? 5 : 1;
      const brakeType = axes[brakeIdx] < -0.5 ? 'axis-from-neg1' : 'axis-from-pos1';
      b.brake = [{ type: brakeType, index: brakeIdx }];
    } else if (edge.pos1.length >= 2) {
      b.throttle = [{ type: 'axis-from-pos1', index: edge.pos1[0] }];
      b.brake = [{ type: 'axis-from-pos1', index: edge.pos1[1] }];
    } else if (edge.neg1.length >= 2) {
      b.throttle = [{ type: 'axis-from-neg1', index: edge.neg1[0] }];
      b.brake = [{ type: 'axis-from-neg1', index: edge.neg1[1] }];
    } else if (edge.pos1.length === 1 && edge.neg1.length === 1) {
      b.throttle = [{ type: 'axis-from-pos1', index: edge.pos1[0] }];
      b.brake = [{ type: 'axis-from-neg1', index: edge.neg1[0] }];
    } else {
      // Combined single-axis pedals fallback
      b.throttle = [{ type: 'axis-neg', index: 1 }];
      b.brake = [{ type: 'axis-pos', index: 1 }];
    }

    b.shiftDown = [{ type: 'button', index: 4 }];
    b.shiftUp = [{ type: 'button', index: 5 }];
    b.nos = [{ type: 'button', index: 0 }];
    b.handbrake = [{ type: 'button', index: 1 }];
    b.toggleTrans = [{ type: 'button', index: 2 }];
    b.camera = [{ type: 'button', index: 3 }];
    b.mirrors = [{ type: 'hat', index: 9, dir: 'up' }];
    b.neutral = [{ type: 'hat', index: 9, dir: 'down' }];
    b.showroom = [{ type: 'button', index: 8 }];
    b.pause = [{ type: 'button', index: 9 }];
    return {
      preset: 'wheel',
      settings: { deadzone: 0.02, linearity: 1.0, sensitivity: 1.0, invertSteer: false },
      bindings: b
    };
  }

  if (presetKey === 'directinput') {
    b.steer = [{ type: 'axis-bipolar', index: 0, invert: false }];
    b.steerLeft = [{ type: 'hat', index: 9, dir: 'left' }];
    b.steerRight = [{ type: 'hat', index: 9, dir: 'right' }];
    const edge = detectEdgeAxes(axes);

    if (TWIN_PS_REGEX.test(id) && btnCount >= 10) {
      // Twin USB Joystick (Vendor 0810:0001) DualShock-adapter layout
      b.throttle = [{ type: 'button', index: 5 }];    // R2
      b.brake = [{ type: 'button', index: 4 }];       // L2
      b.shiftDown = [{ type: 'button', index: 6 }];   // L1
      b.shiftUp = [{ type: 'button', index: 7 }];     // R1
      b.nos = [{ type: 'button', index: 2 }];         // Cross
      b.handbrake = [{ type: 'button', index: 1 }];   // Circle
      b.toggleTrans = [{ type: 'button', index: 3 }]; // Square
      b.camera = [{ type: 'button', index: 0 }];      // Triangle
      b.mirrors = [{ type: 'hat', index: 9, dir: 'up' }];
      b.neutral = [{ type: 'hat', index: 9, dir: 'down' }];
      b.showroom = [{ type: 'button', index: 8 }];    // Select
      b.pause = [{ type: 'button', index: 9 }];       // Start
      b.lookX = [{ type: 'axis-bipolar', index: 2, invert: false }];
      b.lookY = [{ type: 'axis-bipolar', index: 3, invert: false }];
    } else if (btnCount < 8) {
      // Classic retro 2-axis / 4-button USB pad or arcade joystick
      b.throttle = [
        { type: 'axis-neg', index: 1 },
        { type: 'button', index: 0 }
      ];
      b.brake = [
        { type: 'axis-pos', index: 1 },
        { type: 'button', index: 1 }
      ];
      b.nos = [{ type: 'button', index: 2 }];
      b.handbrake = [{ type: 'button', index: 3 }];
      if (btnCount >= 6) {
        b.shiftDown = [{ type: 'button', index: 4 }];
        b.shiftUp = [{ type: 'button', index: 5 }];
      }
    } else if (edge.pos1.length >= 2) {
      b.throttle = [{ type: 'axis-from-pos1', index: edge.pos1[0] }];
      b.brake = [{ type: 'axis-from-pos1', index: edge.pos1[1] }];
      b.nos = [{ type: 'button', index: 0 }];
      b.handbrake = [{ type: 'button', index: 1 }];
      b.shiftDown = [{ type: 'button', index: 4 }];
      b.shiftUp = [{ type: 'button', index: 5 }];
      b.toggleTrans = [{ type: 'button', index: 2 }];
      b.camera = [{ type: 'button', index: 3 }];
      b.mirrors = [{ type: 'hat', index: 9, dir: 'up' }];
      b.neutral = [{ type: 'hat', index: 9, dir: 'down' }];
      b.showroom = [{ type: 'button', index: 8 }];
      b.pause = [{ type: 'button', index: 9 }];
    } else if (edge.neg1.length >= 2) {
      b.throttle = [{ type: 'axis-from-neg1', index: edge.neg1[0] }];
      b.brake = [{ type: 'axis-from-neg1', index: edge.neg1[1] }];
      b.nos = [{ type: 'button', index: 0 }];
      b.handbrake = [{ type: 'button', index: 1 }];
      b.shiftDown = [{ type: 'button', index: 4 }];
      b.shiftUp = [{ type: 'button', index: 5 }];
      b.toggleTrans = [{ type: 'button', index: 2 }];
      b.camera = [{ type: 'button', index: 3 }];
      b.mirrors = [{ type: 'hat', index: 9, dir: 'up' }];
      b.neutral = [{ type: 'hat', index: 9, dir: 'down' }];
      b.showroom = [{ type: 'button', index: 8 }];
      b.pause = [{ type: 'button', index: 9 }];
    } else {
      b.throttle = [{ type: 'button', index: 7 }];
      b.brake = [{ type: 'button', index: 6 }];
      b.nos = [{ type: 'button', index: 0 }];
      b.handbrake = [{ type: 'button', index: 1 }];
      b.shiftDown = [{ type: 'button', index: 4 }];
      b.shiftUp = [{ type: 'button', index: 5 }];
      b.toggleTrans = [{ type: 'button', index: 2 }];
      b.camera = [{ type: 'button', index: 3 }];
      b.mirrors = [{ type: 'hat', index: 9, dir: 'up' }];
      b.neutral = [{ type: 'hat', index: 9, dir: 'down' }];
      b.showroom = [{ type: 'button', index: 8 }];
      b.pause = [{ type: 'button', index: 9 }];
    }
    return {
      preset: 'directinput',
      settings: { deadzone: 0.12, linearity: 1.35, sensitivity: 1.0, invertSteer: false },
      bindings: b
    };
  }

  // Default: 'standard' (Xbox / PlayStation / Switch / W3C Standard Mapping)
  b.steer = [{ type: 'axis-bipolar', index: 0, invert: false }];
  b.steerLeft = [{ type: 'button', index: 14 }];
  b.steerRight = [{ type: 'button', index: 15 }];
  b.throttle = [{ type: 'button', index: 7 }];
  b.brake = [{ type: 'button', index: 6 }];
  b.nos = [{ type: 'button', index: 0 }];
  b.handbrake = [{ type: 'button', index: 1 }];
  b.shiftDown = [{ type: 'button', index: 4 }];
  b.shiftUp = [{ type: 'button', index: 5 }];
  b.neutral = [{ type: 'button', index: 13 }];
  b.toggleTrans = [{ type: 'button', index: 2 }];
  b.camera = [{ type: 'button', index: 3 }];
  b.mirrors = [{ type: 'button', index: 12 }];
  b.showroom = [{ type: 'button', index: 8 }];
  b.pause = [{ type: 'button', index: 9 }];
  b.lookX = [{ type: 'axis-bipolar', index: 2, invert: false }];
  b.lookY = [{ type: 'axis-bipolar', index: 3, invert: false }];
  return {
    preset: 'standard',
    settings: { deadzone: 0.12, linearity: 1.45, sensitivity: 1.0, invertSteer: false },
    bindings: b
  };
}

/**
 * Chooses the best initial preset for a newly detected Gamepad.
 */
export function detectBestPreset(gp, restAxes = null) {
  const id = String((gp && gp.id) || '');
  if (WHEEL_REGEX.test(id)) return 'wheel';
  if (FLIGHT_REGEX.test(id)) return 'flightstick';
  if (TWIN_PS_REGEX.test(id)) return 'directinput';
  if (gp && gp.mapping === 'standard') return 'standard';
  const axes = restAxes || (gp && gp.axes) || [];
  const btnCount = gp && gp.buttons ? gp.buttons.length : 0;
  if (btnCount <= 8 && axes.length >= 2 && axes.length <= 6 && !/gamepad|pad/i.test(id)) {
    return 'flightstick';
  }
  return 'directinput';
}

/**
 * Scores a gamepad slot for rest cleanliness (lower is cleaner).
 * Unplugged ports on dual USB adapters (e.g., Twin USB 0810) often report
 * primary axes pinned at -1/+1 and stuck buttons pressed at rest.
 */
export function scoreSlotCleanliness(gp) {
  if (!gp) return 999;
  let penalty = 0;
  const btns = gp.buttons || [];
  for (let i = 0; i < btns.length; i++) {
    const b = btns[i];
    if (b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5))) {
      penalty += 2;
    }
  }
  const axes = gp.axes || [];
  for (let i = 0; i < Math.min(2, axes.length); i++) {
    const v = axes[i];
    if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) >= 0.95) {
      penalty += 1;
    }
  }
  return penalty;
}

/**
 * Picks the cleanest connected gamepad slot (prefers standard mapping on ties, then lowest index).
 */
export function pickInitialSlot(gps) {
  let bestIdx = -1;
  let bestScore = Infinity;
  let bestStd = false;

  for (let i = 0; i < (gps ? gps.length : 0); i++) {
    const gp = gps[i];
    if (!gp) continue;
    const score = scoreSlotCleanliness(gp);
    const isStd = gp.mapping === 'standard';
    if (
      bestIdx === -1 ||
      score < bestScore ||
      (score === bestScore && isStd && !bestStd)
    ) {
      bestIdx = i;
      bestScore = score;
      bestStd = isStd;
    }
  }
  return bestIdx;
}

const BIPOLAR_ACTIONS = new Set(['steer', 'lookX', 'lookY']);
const ANALOG_DRIVE_ACTIONS = new Set(['steer', 'throttle', 'brake', 'lookX', 'lookY']);

/**
 * Scans all connected gamepads against a captured baseline snapshot to learn a new binding.
 * Supports multi-device and multi-slot rigs by attaching gamepadKey (and gamepadSlot) when
 * input arrives from a secondary device or slot.
 */
export function inferBindingFromDelta(actionKey, snapshot, currentGamepads, primaryKey = null, primarySlot = null) {
  const isBipolar = BIPOLAR_ACTIONS.has(actionKey);
  const preferAnalog = ANALOG_DRIVE_ACTIONS.has(actionKey);
  const connected = [];
  for (let i = 0; i < (currentGamepads ? currentGamepads.length : 0); i++) {
    if (currentGamepads[i]) connected.push({ slot: i, gp: currentGamepads[i] });
  }
  const multiDevice = connected.length > 1;

  let bestAxis = null;
  let bestAxisDelta = 0;
  let bestBtn = null;
  let bestBtnVal = 0;
  let bestHat = null;

  for (const { slot, gp } of connected) {
    const base = snapshot && snapshot[slot];
    if (!base) continue;
    const devKey = normalizeGamepadKey(gp.id);
    const isSecondary = multiDevice && (
      (primarySlot !== null && slot !== primarySlot) ||
      (primaryKey && devKey !== primaryKey)
    );
    const attachKey = isSecondary ? devKey : null;
    const attachSlot = (isSecondary && primarySlot !== null && devKey === primaryKey) ? slot : null;

    // 1. Check axes (including DirectInput POV Hat jumps)
    const axes = gp.axes || [];
    for (let ai = 0; ai < axes.length; ai++) {
      const bVal = typeof base.axes[ai] === 'number' ? base.axes[ai] : 0;
      const cVal = typeof axes[ai] === 'number' ? axes[ai] : 0;

      // POV hat jump from neutral (>1.15) to active direction (<=1.05)
      if (Math.abs(bVal) > 1.15 && Math.abs(cVal) <= 1.05) {
        const hat = decodeHatAxis(cVal);
        const dir = hat.up ? 'up' : (hat.down ? 'down' : (hat.left ? 'left' : (hat.right ? 'right' : null)));
        if (dir && !isBipolar) {
          bestHat = { type: 'hat', index: ai, dir };
          if (attachKey) bestHat.gamepadKey = attachKey;
          if (attachSlot !== null) bestHat.gamepadSlot = attachSlot;
        }
        continue;
      }

      if (Math.abs(bVal) > 1.15 || Math.abs(cVal) > 1.15) continue;

      const delta = cVal - bVal;
      const absDelta = Math.abs(delta);
      if (absDelta > 0.45 && absDelta > bestAxisDelta) {
        bestAxisDelta = absDelta;
        let cand;
        if (isBipolar) {
          cand = { type: 'axis-bipolar', index: ai, invert: false };
        } else if (bVal > 0.72 && delta < -0.45) {
          cand = { type: 'axis-from-pos1', index: ai };
        } else if (bVal < -0.72 && delta > 0.45) {
          cand = { type: 'axis-from-neg1', index: ai };
        } else if (delta < -0.45) {
          cand = { type: 'axis-neg', index: ai };
        } else {
          cand = { type: 'axis-pos', index: ai };
        }
        if (attachKey) cand.gamepadKey = attachKey;
        if (attachSlot !== null) cand.gamepadSlot = attachSlot;
        bestAxis = cand;
      }
    }

    // 2. Check buttons
    const btns = gp.buttons || [];
    for (let bi = 0; bi < btns.length; bi++) {
      const bVal = typeof base.buttons[bi] === 'number' ? base.buttons[bi] : 0;
      const cur = btns[bi];
      const cVal = cur ? (typeof cur.value === 'number' ? cur.value : (cur.pressed ? 1 : 0)) : 0;
      if (bVal < 0.3 && cVal > 0.65 && cVal > bestBtnVal) {
        bestBtnVal = cVal;
        const cand = { type: 'button', index: bi };
        if (attachKey) cand.gamepadKey = attachKey;
        if (attachSlot !== null) cand.gamepadSlot = attachSlot;
        bestBtn = cand;
      }
    }
  }

  // Prefer strong analog axis when binding driving/camera axes on non-standard devices
  if (bestBtn && !(preferAnalog && bestAxis && bestAxisDelta > 0.55)) {
    return bestBtn;
  }
  if (bestHat) return bestHat;
  if (bestAxis) return bestAxis;
  return null;
}

/**
 * Formats a binding into a clean, readable label for the setup UI.
 */
export function formatBindingLabel(binding, familyInfo = null, primaryKey = null) {
  if (!binding) return 'Unbound';
  const labels = (familyInfo && familyInfo.buttonLabels) || [];
  let core = 'Unknown';

  if (binding.type === 'button') {
    core = labels[binding.index] || `Btn ${binding.index}`;
  } else if (binding.type === 'axis-bipolar') {
    const stdName = binding.index === 0 ? 'L-Stick X' : (binding.index === 2 ? 'R-Stick X' : (binding.index === 3 ? 'R-Stick Y' : `Axis ${binding.index}`));
    const name = (familyInfo && (familyInfo.family === 'xbox' || familyInfo.family === 'playstation' || familyInfo.family === 'nintendo'))
      ? stdName
      : `Axis ${binding.index}`;
    core = binding.invert ? `${name} (Inv)` : name;
  } else if (binding.type === 'axis-neg') {
    core = `Axis ${binding.index} (-)`;
  } else if (binding.type === 'axis-pos') {
    core = `Axis ${binding.index} (+)`;
  } else if (binding.type === 'axis-from-pos1') {
    core = `Axis ${binding.index} (Inv Pedal)`;
  } else if (binding.type === 'axis-from-neg1') {
    core = `Axis ${binding.index} (Pedal)`;
  } else if (binding.type === 'hat') {
    const dirLbl = binding.dir ? binding.dir.charAt(0).toUpperCase() + binding.dir.slice(1) : '?';
    core = `Hat ${dirLbl}`;
  }

  if (binding.gamepadKey && primaryKey && binding.gamepadKey !== primaryKey) {
    return `${core} · Dev2`;
  }
  return core;
}

// ============================================================================
// RUNTIME CONTROLLER & VIRTUAL JOYSTICK MANAGER
// ============================================================================

function safeStorageGet(key) {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key, val) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, val);
  } catch {
    // ignore quota / private mode failures
  }
}

function cloneProfile(p) {
  return JSON.parse(JSON.stringify(p));
}

function isSameBinding(a, b) {
  return !!(a && b && a.type === b.type && a.index === b.index && a.dir === b.dir && !!a.invert === !!b.invert && (a.gamepadKey || '') === (b.gamepadKey || ''));
}

export function createControllerManager(callbacks = {}) {
  const cb = callbacks || {};

  // Global preferences
  let settings = {
    virtualMode: 'off',   // 'off' | 'dual' | 'single'
    rumbleEnabled: true,
    selectedSlot: 'auto'  // 'auto' | 0 | 1 | 2 | 3
  };
  try {
    const saved = safeStorageGet(STORAGE_SETTINGS_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        if (parsed.virtualMode === 'off' || parsed.virtualMode === 'dual' || parsed.virtualMode === 'single') {
          settings.virtualMode = parsed.virtualMode;
        }
        if (typeof parsed.rumbleEnabled === 'boolean') settings.rumbleEnabled = parsed.rumbleEnabled;
        if (parsed.selectedSlot === 'auto' || (Number.isInteger(parsed.selectedSlot) && parsed.selectedSlot >= 0 && parsed.selectedSlot <= 3)) {
          settings.selectedSlot = parsed.selectedSlot;
        }
      }
    }
  } catch {
    // use defaults
  }

  function saveSettings() {
    safeStorageSet(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
  }

  // Runtime state
  let activeSlot = -1;
  let lastConnectedCount = 0;
  let lastReportedKey = '';
  let lastRumbleMs = 0;
  let modalOpen = false;
  let lastState = {
    steer: 0,
    throttle: 0,
    brake: 0,
    handbrake: false,
    nos: false,
    lookX: 0,
    lookY: 0,
    source: 'none',
    deviceName: '',
    connected: false,
    virtualActive: false
  };

  // Edge tracking & UI repeat timers
  const prevPressed = Object.create(null);
  const uiTimers = { left: 0, right: 0, up: 0, down: 0 };
  const prevUi = { confirm: false, back: false, custom: false, mode: false };
  const prevSlotSnapshots = [];
  let uiLockoutTimer = 0.35;
  let lastGameState = '';

  // Rebind ("Learn") state
  let learningAction = null;
  let learningSnapshot = null;
  let learningStartedAt = 0;

  // Profile cache (per normalized gamepad key)
  const profileCache = new Map();

  function pollRawGamepads() {
    try {
      if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
      const list = navigator.getGamepads();
      if (!list) return [];
      const out = [];
      for (let i = 0; i < list.length; i++) {
        out.push(list[i] && list[i].connected ? list[i] : null);
      }
      return out;
    } catch {
      return [];
    }
  }

  function loadOrCreateProfile(gp) {
    const key = normalizeGamepadKey(gp.id);
    if (profileCache.has(key)) return profileCache.get(key);

    const saved = safeStorageGet(STORAGE_PROFILE_PREFIX + key);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed && parsed.bindings && parsed.settings) {
          if (!Array.isArray(parsed.restAxes)) parsed.restAxes = gp.axes ? Array.from(gp.axes) : [];
          // Ensure every ACTION_DEFS key exists
          for (const def of ACTION_DEFS) {
            if (!Array.isArray(parsed.bindings[def.key])) parsed.bindings[def.key] = [];
          }
          profileCache.set(key, parsed);
          return parsed;
        }
      } catch {
        // fall through to auto-detect
      }
    }

    const restAxes = (gp.axes && scoreSlotCleanliness(gp) === 0)
      ? Array.from(gp.axes)
      : (gp.axes ? gp.axes.map(() => 0) : []);
    const preset = detectBestPreset(gp, restAxes);
    const prof = buildPresetProfile(preset, gp, restAxes);
    prof.restAxes = restAxes;
    prof.deviceId = gp.id;
    profileCache.set(key, prof);
    saveProfile(key, prof);
    return prof;
  }

  function saveProfile(key, prof) {
    safeStorageSet(STORAGE_PROFILE_PREFIX + key, JSON.stringify(prof));
  }

  function snapshotSlot(gp) {
    if (!gp) return null;
    return {
      axes: gp.axes ? Array.from(gp.axes) : [],
      buttons: gp.buttons ? gp.buttons.map(b => (b ? (typeof b.value === 'number' ? b.value : (b.pressed ? 1 : 0)) : 0)) : []
    };
  }

  function getActiveGamepad(gps, allowDeltaSwitch = false) {
    // Explicit slot selection
    if (settings.selectedSlot !== 'auto') {
      const s = settings.selectedSlot;
      if (gps[s]) {
        activeSlot = s;
        return gps[s];
      }
    }

    // If current slot is unset or disconnected, pick the cleanest slot (ignores unplugged/stuck ports)
    if (activeSlot === -1 || !gps[activeSlot]) {
      activeSlot = pickInitialSlot(gps);
      return activeSlot >= 0 ? (gps[activeSlot] || null) : null;
    }

    // Only switch away from a connected slot when another slot shows real frame-to-frame input delta
    if (allowDeltaSwitch) {
      let bestDeltaSlot = -1;
      let bestDelta = 0;
      for (let i = 0; i < gps.length; i++) {
        const gp = gps[i];
        const prev = prevSlotSnapshots[i];
        if (!gp || !prev || i === activeSlot) continue;

        const btns = gp.buttons || [];
        for (let bi = 0; bi < btns.length; bi++) {
          const cur = btns[bi] ? (typeof btns[bi].value === 'number' ? btns[bi].value : (btns[bi].pressed ? 1 : 0)) : 0;
          const old = typeof prev.buttons[bi] === 'number' ? prev.buttons[bi] : 0;
          const d = Math.abs(cur - old);
          if (d > 0.5 && d > bestDelta) {
            bestDelta = d;
            bestDeltaSlot = i;
          }
        }
        const axes = gp.axes || [];
        for (let ai = 0; ai < axes.length; ai++) {
          const cur = axes[ai];
          const old = prev.axes[ai];
          if (typeof cur !== 'number' || typeof old !== 'number' || Math.abs(cur) > 1.15 || Math.abs(old) > 1.15) continue;
          const d = Math.abs(cur - old);
          if (d > 0.30 && d > bestDelta) {
            bestDelta = d;
            bestDeltaSlot = i;
          }
        }
      }
      if (bestDeltaSlot !== -1) activeSlot = bestDeltaSlot;
    }

    return activeSlot >= 0 ? (gps[activeSlot] || null) : null;
  }

  function resolveDeviceForBinding(binding, primaryGp, gps) {
    if (!binding || !binding.gamepadKey) return primaryGp;
    if (Number.isInteger(binding.gamepadSlot)) {
      const slotGp = gps[binding.gamepadSlot];
      if (slotGp && normalizeGamepadKey(slotGp.id) === binding.gamepadKey) return slotGp;
    }
    for (let i = 0; i < gps.length; i++) {
      if (gps[i] && normalizeGamepadKey(gps[i].id) === binding.gamepadKey) {
        return gps[i];
      }
    }
    return null;
  }

  function evalActionRaw(bindingsArr, primaryGp, primaryProf, gps, bipolar = false) {
    if (!bindingsArr || !bindingsArr.length || !primaryGp) return 0;
    let best = 0;
    for (let i = 0; i < bindingsArr.length; i++) {
      const bind = bindingsArr[i];
      const dev = resolveDeviceForBinding(bind, primaryGp, gps);
      if (!dev) continue;
      const devProf = dev === primaryGp ? primaryProf : loadOrCreateProfile(dev);
      const val = readBindingValue(bind, dev, devProf ? devProf.restAxes : null);
      if (bipolar) {
        if (Math.abs(val) > Math.abs(best)) best = val;
      } else {
        if (val > best) best = val;
      }
    }
    return best;
  }

  // ==========================================================================
  // ON-SCREEN VIRTUAL ANALOG JOYSTICK (WORKS ON BOTH DESKTOP & MOBILE)
  // ==========================================================================
  const vjLayer = typeof document !== 'undefined' ? document.getElementById('virtual-joystick-layer') : null;
  const vjPad = typeof document !== 'undefined' ? document.getElementById('vj-stick-pad') : null;
  const vjKnob = typeof document !== 'undefined' ? document.getElementById('vj-stick-knob') : null;
  const vjModeLbl = typeof document !== 'undefined' ? document.getElementById('vj-mode-lbl') : null;
  const vjPedalsRow = typeof document !== 'undefined' ? document.getElementById('vj-pedals-row') : null;

  const vInput = {
    stickX: 0,
    stickY: 0,
    gas: 0,
    brake: 0,
    nos: false,
    handbrake: false,
    activePointerId: null
  };

  function resetVirtualStick() {
    vInput.stickX = 0;
    vInput.stickY = 0;
    vInput.activePointerId = null;
    if (vjKnob) vjKnob.style.transform = 'translate(-50%, -50%)';
  }

  function updateVirtualStickFromEvent(e) {
    if (!vjPad || !vjKnob) return;
    const rect = vjPad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = Math.max(24, rect.width * 0.38);
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    const nx = dx / maxR;
    const ny = dy / maxR;
    vInput.stickX = clamp(nx, -1, 1);
    vInput.stickY = settings.virtualMode === 'single' ? clamp(ny, -1, 1) : 0;
    const knobY = settings.virtualMode === 'single' ? dy : 0;
    vjKnob.style.transform = `translate(calc(-50% + ${dx.toFixed(1)}px), calc(-50% + ${knobY.toFixed(1)}px))`;
  }

  if (vjPad) {
    vjPad.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      if (cb.onWakeAudio) cb.onWakeAudio();
      vInput.activePointerId = e.pointerId;
      try { vjPad.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      updateVirtualStickFromEvent(e);
    });
    vjPad.addEventListener('pointermove', e => {
      if (vInput.activePointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      updateVirtualStickFromEvent(e);
    });
    const endStick = e => {
      if (vInput.activePointerId !== null && e.pointerId !== vInput.activePointerId) return;
      e.stopPropagation();
      resetVirtualStick();
    };
    vjPad.addEventListener('pointerup', endStick);
    vjPad.addEventListener('pointercancel', endStick);
    vjPad.addEventListener('lostpointercapture', endStick);
  }

  function bindVjButton(id, onChange) {
    const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (!el) return;
    let activePid = null;
    el.addEventListener('pointerdown', e => {
      e.preventDefault();
      e.stopPropagation();
      if (cb.onWakeAudio) cb.onWakeAudio();
      activePid = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      el.classList.add('pressed');
      onChange(true);
    });
    const release = e => {
      if (activePid !== null && e.pointerId !== activePid) return;
      e.stopPropagation();
      activePid = null;
      el.classList.remove('pressed');
      onChange(false);
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);
  }

  bindVjButton('vj-gas', v => { vInput.gas = v ? 1 : 0; });
  bindVjButton('vj-brake', v => { vInput.brake = v ? 1 : 0; });
  bindVjButton('vj-nos', v => { vInput.nos = v; });
  bindVjButton('vj-hb', v => { vInput.handbrake = v; });
  bindVjButton('vj-shift-up', v => { if (v && cb.onShiftUp) cb.onShiftUp(); });
  bindVjButton('vj-shift-down', v => { if (v && cb.onShiftDown) cb.onShiftDown(); });
  bindVjButton('vj-neutral', v => { if (v && cb.onNeutral) cb.onNeutral(); });

  function syncVirtualVisibility(gameState, isMobile = false) {
    const active = gameState === 'playing' && settings.virtualMode !== 'off' && !modalOpen;
    if (vjLayer) {
      vjLayer.classList.toggle('hidden', !active);
      vjLayer.dataset.mode = settings.virtualMode;
    }
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.toggle('vj-active', active);
    }
    if (vjPedalsRow) {
      vjPedalsRow.classList.toggle('hidden', settings.virtualMode === 'single');
    }
    if (vjModeLbl) {
      vjModeLbl.textContent = settings.virtualMode === 'single' ? '360° STICK' : 'STEER STICK';
    }
    if (!active) {
      resetVirtualStick();
      vInput.gas = 0;
      vInput.brake = 0;
      vInput.nos = false;
      vInput.handbrake = false;
    }
    return settings.virtualMode !== 'off';
  }

  // ==========================================================================
  // MODAL UI (DEVICE, PRESETS, VIRTUAL STICK, TUNING, REBIND, DIAGNOSTICS)
  // ==========================================================================
  const modalEl = typeof document !== 'undefined' ? document.getElementById('controller-modal') : null;
  const btnCloseModal = typeof document !== 'undefined' ? document.getElementById('btn-ctrl-close') : null;
  const btnDoneModal = typeof document !== 'undefined' ? document.getElementById('btn-ctrl-done') : null;
  const btnResetDefaults = typeof document !== 'undefined' ? document.getElementById('btn-ctrl-reset') : null;
  const btnCalibrate = typeof document !== 'undefined' ? document.getElementById('btn-ctrl-calibrate') : null;
  const deviceSelectEl = typeof document !== 'undefined' ? document.getElementById('ctrl-device-select') : null;
  const statusPillEl = typeof document !== 'undefined' ? document.getElementById('ctrl-status-pill') : null;
  const wakeHintEl = typeof document !== 'undefined' ? document.getElementById('ctrl-wake-hint') : null;
  const presetRowEl = typeof document !== 'undefined' ? document.getElementById('ctrl-preset-row') : null;
  const virtualRowEl = typeof document !== 'undefined' ? document.getElementById('ctrl-virtual-row') : null;

  const slDeadzone = typeof document !== 'undefined' ? document.getElementById('ctrl-deadzone') : null;
  const valDeadzone = typeof document !== 'undefined' ? document.getElementById('ctrl-deadzone-val') : null;
  const slSensitivity = typeof document !== 'undefined' ? document.getElementById('ctrl-sensitivity') : null;
  const valSensitivity = typeof document !== 'undefined' ? document.getElementById('ctrl-sensitivity-val') : null;
  const slLinearity = typeof document !== 'undefined' ? document.getElementById('ctrl-linearity') : null;
  const valLinearity = typeof document !== 'undefined' ? document.getElementById('ctrl-linearity-val') : null;
  const chkInvertSteer = typeof document !== 'undefined' ? document.getElementById('ctrl-invert-steer') : null;
  const chkRumble = typeof document !== 'undefined' ? document.getElementById('ctrl-rumble') : null;

  const monSteerFill = typeof document !== 'undefined' ? document.getElementById('ctrl-mon-steer') : null;
  const monSteerVal = typeof document !== 'undefined' ? document.getElementById('ctrl-mon-steer-val') : null;
  const monThrFill = typeof document !== 'undefined' ? document.getElementById('ctrl-mon-thr') : null;
  const monThrVal = typeof document !== 'undefined' ? document.getElementById('ctrl-mon-thr-val') : null;
  const monBrkFill = typeof document !== 'undefined' ? document.getElementById('ctrl-mon-brk') : null;
  const monBrkVal = typeof document !== 'undefined' ? document.getElementById('ctrl-mon-brk-val') : null;
  const monNosBadge = typeof document !== 'undefined' ? document.getElementById('ctrl-mon-nos') : null;
  const monHbBadge = typeof document !== 'undefined' ? document.getElementById('ctrl-mon-hb') : null;

  const bindGridEl = typeof document !== 'undefined' ? document.getElementById('ctrl-bind-grid') : null;
  const diagDetailsEl = typeof document !== 'undefined' ? document.getElementById('ctrl-diag-details') : null;
  const diagContentEl = typeof document !== 'undefined' ? document.getElementById('ctrl-diag-content') : null;

  function notifyConnection(gps, force = false, eventText = null) {
    const connectedCount = gps.filter(Boolean).length;
    const primaryGp = getActiveGamepad(gps);
    const family = primaryGp ? detectControllerFamily(primaryGp) : null;
    const infoKey = `${connectedCount}|${primaryGp ? normalizeGamepadKey(primaryGp.id) : ''}|${settings.virtualMode}`;

    if (force || infoKey !== lastReportedKey || eventText) {
      lastReportedKey = infoKey;
      if (cb.onConnectionChange) {
        cb.onConnectionChange({
          connected: connectedCount > 0,
          count: connectedCount,
          name: family ? family.shortName : '',
          id: primaryGp ? primaryGp.id : '',
          virtualMode: settings.virtualMode,
          eventText
        });
      }
    }
    lastConnectedCount = connectedCount;
  }

  function renderPresetButtons(activePreset) {
    if (!presetRowEl) return;
    presetRowEl.querySelectorAll('.ctrl-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.preset === activePreset);
    });
  }

  function renderVirtualButtons() {
    if (!virtualRowEl) return;
    virtualRowEl.querySelectorAll('.ctrl-pill').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.virtual === settings.virtualMode);
    });
  }

  function renderModal(gps = null) {
    if (!modalOpen || !modalEl) return;
    const list = gps || pollRawGamepads();
    const connected = list.filter(Boolean);
    const primaryGp = getActiveGamepad(list);
    const prof = primaryGp ? loadOrCreateProfile(primaryGp) : null;
    const family = primaryGp ? detectControllerFamily(primaryGp) : null;
    const primaryKey = primaryGp ? normalizeGamepadKey(primaryGp.id) : null;

    // Device dropdown
    if (deviceSelectEl) {
      const prevVal = String(settings.selectedSlot);
      deviceSelectEl.innerHTML = '';
      const autoOpt = document.createElement('option');
      autoOpt.value = 'auto';
      autoOpt.textContent = connected.length
        ? `Auto-Detect Active (${connected.length} connected)`
        : 'Auto-Detect (No hardware detected)';
      deviceSelectEl.appendChild(autoOpt);
      for (let i = 0; i < list.length; i++) {
        const gp = list[i];
        if (!gp) continue;
        const opt = document.createElement('option');
        opt.value = String(i);
        const fam = detectControllerFamily(gp);
        const shortId = gp.id.length > 42 ? gp.id.slice(0, 42) + '…' : gp.id;
        opt.textContent = `Slot ${i + 1}: ${fam.shortName} — ${shortId}`;
        deviceSelectEl.appendChild(opt);
      }
      deviceSelectEl.value = Array.from(deviceSelectEl.options).some(o => o.value === prevVal) ? prevVal : 'auto';
    }

    if (statusPillEl) {
      if (primaryGp && settings.virtualMode !== 'off') {
        statusPillEl.textContent = `${family.shortName} + Virtual Stick`;
        statusPillEl.className = 'ctrl-status-pill connected';
      } else if (primaryGp) {
        statusPillEl.textContent = `${family.shortName} Connected`;
        statusPillEl.className = 'ctrl-status-pill connected';
      } else if (settings.virtualMode !== 'off') {
        statusPillEl.textContent = settings.virtualMode === 'single' ? 'Virtual 360° Stick' : 'Virtual Analog Stick';
        statusPillEl.className = 'ctrl-status-pill virtual';
      } else {
        statusPillEl.textContent = 'No Controller Connected';
        statusPillEl.className = 'ctrl-status-pill';
      }
    }

    if (wakeHintEl) {
      wakeHintEl.classList.toggle('hidden', connected.length > 0);
    }

    renderPresetButtons(prof ? prof.preset : 'standard');
    renderVirtualButtons();

    // Sliders & toggles
    const s = prof ? prof.settings : { deadzone: 0.12, linearity: 1.45, sensitivity: 1.0, invertSteer: false };
    if (slDeadzone) slDeadzone.value = String(s.deadzone);
    if (valDeadzone) valDeadzone.textContent = `${Math.round(s.deadzone * 100)}%`;
    if (slSensitivity) slSensitivity.value = String(s.sensitivity);
    if (valSensitivity) valSensitivity.textContent = `${s.sensitivity.toFixed(2)}×`;
    if (slLinearity) slLinearity.value = String(s.linearity);
    if (valLinearity) valLinearity.textContent = s.linearity.toFixed(2);
    if (chkInvertSteer) chkInvertSteer.checked = !!s.invertSteer;
    if (chkRumble) chkRumble.checked = !!settings.rumbleEnabled;

    const disableHardware = !primaryGp;
    if (btnCalibrate) btnCalibrate.disabled = disableHardware;
    if (btnResetDefaults) btnResetDefaults.disabled = disableHardware;

    // Bindings grid
    if (bindGridEl) {
      bindGridEl.innerHTML = '';
      for (const def of ACTION_DEFS) {
        const row = document.createElement('div');
        row.className = 'ctrl-bind-row';

        const lbl = document.createElement('span');
        lbl.className = 'ctrl-bind-name';
        lbl.textContent = def.label;

        const valBtn = document.createElement('button');
        valBtn.type = 'button';
        valBtn.className = 'ctrl-bind-btn' + (learningAction === def.key ? ' listening' : '');
        valBtn.disabled = disableHardware && learningAction !== def.key;

        if (learningAction === def.key) {
          valBtn.textContent = 'Move / Press...';
        } else if (prof) {
          const arr = prof.bindings[def.key] || [];
          valBtn.textContent = arr.length
            ? arr.map(bi => formatBindingLabel(bi, family, primaryKey)).join(' / ')
            : 'Unbound';
        } else {
          valBtn.textContent = '—';
        }

        valBtn.addEventListener('click', () => {
          if (!primaryGp) return;
          if (learningAction === def.key) {
            cancelLearning();
          } else {
            startLearning(def.key);
          }
        });

        const clrBtn = document.createElement('button');
        clrBtn.type = 'button';
        clrBtn.className = 'ctrl-bind-clr';
        clrBtn.title = `Clear ${def.label}`;
        clrBtn.textContent = '✕';
        clrBtn.disabled = disableHardware || !prof || !(prof.bindings[def.key] && prof.bindings[def.key].length);
        clrBtn.addEventListener('click', () => {
          if (!primaryGp || !prof) return;
          prof.bindings[def.key] = [];
          saveProfile(primaryKey, prof);
          renderModal();
        });

        row.appendChild(lbl);
        row.appendChild(valBtn);
        row.appendChild(clrBtn);
        bindGridEl.appendChild(row);
      }
    }
  }

  function startLearning(actionKey) {
    const gps = pollRawGamepads();
    const snap = [];
    for (let i = 0; i < gps.length; i++) {
      const gp = gps[i];
      if (!gp) { snap.push(null); continue; }
      snap.push({
        axes: gp.axes ? Array.from(gp.axes) : [],
        buttons: gp.buttons ? gp.buttons.map(b => (b ? (typeof b.value === 'number' ? b.value : (b.pressed ? 1 : 0)) : 0)) : []
      });
    }
    learningAction = actionKey;
    learningSnapshot = snap;
    learningStartedAt = performance.now();
    renderModal(gps);
  }

  function cancelLearning() {
    if (!learningAction) return;
    learningAction = null;
    learningSnapshot = null;
    renderModal();
  }

  function updateModalTelemetry(gps, state) {
    if (!modalOpen) return;

    if (monSteerFill) {
      const pct = Math.abs(state.steer) * 50;
      monSteerFill.style.width = `${pct.toFixed(1)}%`;
      monSteerFill.style.left = state.steer >= 0 ? '50%' : `${(50 - pct).toFixed(1)}%`;
    }
    if (monSteerVal) monSteerVal.textContent = `${Math.round(state.steer * 100)}%`;
    if (monThrFill) monThrFill.style.width = `${(state.throttle * 100).toFixed(1)}%`;
    if (monThrVal) monThrVal.textContent = `${Math.round(state.throttle * 100)}%`;
    if (monBrkFill) monBrkFill.style.width = `${(state.brake * 100).toFixed(1)}%`;
    if (monBrkVal) monBrkVal.textContent = `${Math.round(state.brake * 100)}%`;
    if (monNosBadge) monNosBadge.classList.toggle('on', !!state.nos);
    if (monHbBadge) monHbBadge.classList.toggle('on', !!state.handbrake);

    if (diagDetailsEl && diagDetailsEl.open && diagContentEl) {
      const connected = gps.map((g, i) => ({ g, i })).filter(x => x.g);
      if (!connected.length) {
        diagContentEl.textContent = 'No physical gamepads detected. Connect via USB/Bluetooth and press any button to wake.';
      } else {
        let html = '';
        for (const { g, i } of connected) {
          const ax = (g.axes || []).map((v, ai) => `<span class="diag-chip">A${ai}: ${v.toFixed(2)}</span>`).join('');
          const bt = (g.buttons || []).map((b, bi) => {
            const val = b ? (typeof b.value === 'number' ? b.value : (b.pressed ? 1 : 0)) : 0;
            const on = val > 0.1 || (b && b.pressed);
            return `<span class="diag-chip${on ? ' active' : ''}">B${bi}:${val > 0.01 && val < 0.99 ? val.toFixed(1) : (on ? '1' : '0')}</span>`;
          }).join('');
          html += `<div class="diag-dev"><strong>Slot ${i + 1}</strong> · ${g.mapping || 'raw'} · ${g.id}<div class="diag-row">${ax}</div><div class="diag-row">${bt}</div></div>`;
        }
        diagContentEl.innerHTML = html;
      }
    }
  }

  function openModal() {
    if (!modalEl) return;
    modalOpen = true;
    modalEl.classList.remove('hidden');
    if (cb.onModalToggle) cb.onModalToggle(true);
    renderModal();
  }

  function closeModal() {
    if (!modalEl) return;
    learningAction = null;
    learningSnapshot = null;
    modalOpen = false;
    uiLockoutTimer = 0.30;
    modalEl.classList.add('hidden');
    if (cb.onModalToggle) cb.onModalToggle(false);
  }

  function handleEscape() {
    if (!modalOpen) return false;
    if (learningAction) {
      cancelLearning();
      return true;
    }
    closeModal();
    return true;
  }

  // Wire modal event listeners
  if (btnCloseModal) btnCloseModal.addEventListener('click', closeModal);
  if (btnDoneModal) btnDoneModal.addEventListener('click', closeModal);
  if (modalEl) {
    modalEl.addEventListener('pointerdown', e => {
      if (e.target === modalEl) closeModal();
    });
  }

  if (deviceSelectEl) {
    deviceSelectEl.addEventListener('change', () => {
      settings.selectedSlot = deviceSelectEl.value === 'auto' ? 'auto' : parseInt(deviceSelectEl.value, 10);
      saveSettings();
      const gps = pollRawGamepads();
      notifyConnection(gps, true);
      renderModal(gps);
    });
  }

  if (presetRowEl) {
    presetRowEl.querySelectorAll('.ctrl-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        const gps = pollRawGamepads();
        const primaryGp = getActiveGamepad(gps);
        if (!primaryGp) return;
        const key = normalizeGamepadKey(primaryGp.id);
        const oldProf = loadOrCreateProfile(primaryGp);
        const restAxes = oldProf.restAxes || (primaryGp.axes ? Array.from(primaryGp.axes) : []);
        const nextProf = buildPresetProfile(btn.dataset.preset, primaryGp, restAxes);
        nextProf.restAxes = restAxes;
        nextProf.deviceId = primaryGp.id;
        profileCache.set(key, nextProf);
        saveProfile(key, nextProf);
        renderModal(gps);
      });
    });
  }

  if (virtualRowEl) {
    virtualRowEl.querySelectorAll('.ctrl-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        settings.virtualMode = btn.dataset.virtual;
        saveSettings();
        renderVirtualButtons();
        const gps = pollRawGamepads();
        notifyConnection(gps, true);
        if (modalOpen) renderModal(gps);
        if (cb.onVirtualModeChange) cb.onVirtualModeChange(settings.virtualMode);
      });
    });
  }

  function updatePrimarySetting(field, value) {
    const gps = pollRawGamepads();
    const primaryGp = getActiveGamepad(gps);
    if (!primaryGp) return;
    const key = normalizeGamepadKey(primaryGp.id);
    const prof = loadOrCreateProfile(primaryGp);
    prof.settings[field] = value;
    saveProfile(key, prof);
  }

  if (slDeadzone) {
    slDeadzone.addEventListener('input', () => {
      const v = parseFloat(slDeadzone.value);
      if (valDeadzone) valDeadzone.textContent = `${Math.round(v * 100)}%`;
      updatePrimarySetting('deadzone', v);
    });
  }
  if (slSensitivity) {
    slSensitivity.addEventListener('input', () => {
      const v = parseFloat(slSensitivity.value);
      if (valSensitivity) valSensitivity.textContent = `${v.toFixed(2)}×`;
      updatePrimarySetting('sensitivity', v);
    });
  }
  if (slLinearity) {
    slLinearity.addEventListener('input', () => {
      const v = parseFloat(slLinearity.value);
      if (valLinearity) valLinearity.textContent = v.toFixed(2);
      updatePrimarySetting('linearity', v);
    });
  }
  if (chkInvertSteer) {
    chkInvertSteer.addEventListener('change', () => {
      updatePrimarySetting('invertSteer', !!chkInvertSteer.checked);
    });
  }
  if (chkRumble) {
    chkRumble.addEventListener('change', () => {
      settings.rumbleEnabled = !!chkRumble.checked;
      saveSettings();
    });
  }

  if (btnCalibrate) {
    btnCalibrate.addEventListener('click', () => {
      const gps = pollRawGamepads();
      const primaryGp = getActiveGamepad(gps);
      if (!primaryGp) return;
      const key = normalizeGamepadKey(primaryGp.id);
      const prof = loadOrCreateProfile(primaryGp);
      prof.restAxes = primaryGp.axes ? Array.from(primaryGp.axes) : [];
      saveProfile(key, prof);
      btnCalibrate.textContent = 'Calibrated ✓';
      setTimeout(() => { btnCalibrate.textContent = 'Calibrate Rest / Center'; }, 1200);
    });
  }

  if (btnResetDefaults) {
    btnResetDefaults.addEventListener('click', () => {
      const gps = pollRawGamepads();
      const primaryGp = getActiveGamepad(gps);
      if (!primaryGp) return;
      const key = normalizeGamepadKey(primaryGp.id);
      const restAxes = primaryGp.axes ? Array.from(primaryGp.axes) : [];
      const preset = detectBestPreset(primaryGp, restAxes);
      const fresh = buildPresetProfile(preset, primaryGp, restAxes);
      fresh.restAxes = restAxes;
      fresh.deviceId = primaryGp.id;
      profileCache.set(key, fresh);
      saveProfile(key, fresh);
      renderModal(gps);
    });
  }

  // Hot-plug listeners
  if (typeof window !== 'undefined') {
    window.addEventListener('gamepadconnected', e => {
      const gps = pollRawGamepads();
      const gp = e && e.gamepad ? e.gamepad : null;
      if (gp) loadOrCreateProfile(gp);
      const fam = gp ? detectControllerFamily(gp) : null;
      notifyConnection(gps, true, fam ? `${fam.shortName} Connected` : 'Controller Connected');
      if (modalOpen) renderModal(gps);
    });
    window.addEventListener('gamepaddisconnected', e => {
      const gps = pollRawGamepads();
      const gp = e && e.gamepad ? e.gamepad : null;
      const fam = gp ? detectControllerFamily(gp) : null;
      if (activeSlot >= 0 && !gps[activeSlot]) activeSlot = -1;
      notifyConnection(gps, true, fam ? `${fam.shortName} Disconnected` : 'Controller Disconnected');
      if (modalOpen) renderModal(gps);
    });
  }

  // Safe throttled haptic feedback
  function rumble(strong = 0.5, weak = 0.5, durationMs = 120) {
    if (!settings.rumbleEnabled) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - lastRumbleMs < 65) return;
    const gps = pollRawGamepads();
    const gp = getActiveGamepad(gps);
    if (!gp) return;
    lastRumbleMs = now;
    try {
      if (gp.vibrationActuator && typeof gp.vibrationActuator.playEffect === 'function') {
        gp.vibrationActuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: Math.max(20, Math.min(800, durationMs)),
          strongMagnitude: clamp(strong, 0, 1),
          weakMagnitude: clamp(weak, 0, 1)
        }).catch(() => {});
      } else if (gp.hapticActuators && gp.hapticActuators[0] && typeof gp.hapticActuators[0].pulse === 'function') {
        gp.hapticActuators[0].pulse(clamp(Math.max(strong, weak), 0, 1), Math.max(20, Math.min(800, durationMs))).catch(() => {});
      }
    } catch {
      // unsupported actuator
    }
  }

  function isEdge(key, isDown) {
    const fired = isDown && !prevPressed[key];
    prevPressed[key] = !!isDown;
    return fired;
  }

  // Main per-frame update
  function update(dt, gameState) {
    if (gameState !== lastGameState) {
      lastGameState = gameState;
      uiLockoutTimer = 0.30;
    }
    if (uiLockoutTimer > 0) {
      uiLockoutTimer = Math.max(0, uiLockoutTimer - dt);
    }

    const gps = pollRawGamepads();
    const connectedCount = gps.filter(Boolean).length;
    if (connectedCount !== lastConnectedCount) {
      notifyConnection(gps, true);
      if (modalOpen) renderModal(gps);
    }

    const primaryGp = getActiveGamepad(gps, true);
    const prof = primaryGp ? loadOrCreateProfile(primaryGp) : null;
    const primaryKey = primaryGp ? normalizeGamepadKey(primaryGp.id) : null;

    // Interactive Rebind ("Learn") mode
    if (modalOpen && learningAction && primaryGp) {
      const now = performance.now();
      if (now - learningStartedAt > 180) {
        const found = inferBindingFromDelta(learningAction, learningSnapshot, gps, primaryKey, activeSlot);
        if (found) {
          if (BIPOLAR_ACTIONS.has(learningAction)) {
            prof.bindings[learningAction] = [found];
          } else {
            const existing = prof.bindings[learningAction] || [];
            if (!existing.some(e => isSameBinding(e, found))) {
              prof.bindings[learningAction] = [found];
            }
          }
          saveProfile(primaryKey, prof);
          learningAction = null;
          learningSnapshot = null;
          renderModal(gps);
        }
      }
    }

    // Gather hardware inputs
    let hwSteer = 0, hwThrottle = 0, hwBrake = 0, hwNos = false, hwHb = false;
    let hwLookX = 0, hwLookY = 0;

    if (primaryGp && prof) {
      const s = prof.settings;
      const b = prof.bindings;

      const rawSteer = evalActionRaw(b.steer, primaryGp, prof, gps, true);
      const shapedSteer = shapeAxis(rawSteer, s.deadzone, s.linearity, s.sensitivity);
      const btnLeft = evalActionRaw(b.steerLeft, primaryGp, prof, gps, false) > 0.5 ? -1 : 0;
      const btnRight = evalActionRaw(b.steerRight, primaryGp, prof, gps, false) > 0.5 ? 1 : 0;
      hwSteer = clamp((s.invertSteer ? -shapedSteer : shapedSteer) + btnLeft + btnRight, -1, 1);

      const rawThr = evalActionRaw(b.throttle, primaryGp, prof, gps, false);
      const rawBrk = evalActionRaw(b.brake, primaryGp, prof, gps, false);
      hwThrottle = shapeTrigger(rawThr, 0.04);
      hwBrake = shapeTrigger(rawBrk, 0.04);

      hwNos = evalActionRaw(b.nos, primaryGp, prof, gps, false) > 0.5;
      hwHb = evalActionRaw(b.handbrake, primaryGp, prof, gps, false) > 0.5;

      hwLookX = shapeAxis(evalActionRaw(b.lookX, primaryGp, prof, gps, true), Math.max(0.10, s.deadzone), 1.25, 1.0);
      hwLookY = shapeAxis(evalActionRaw(b.lookY, primaryGp, prof, gps, true), Math.max(0.10, s.deadzone), 1.25, 1.0);

      // Wake audio when any physical driving input is used
      if ((Math.abs(hwSteer) > 0.25 || hwThrottle > 0.25 || hwBrake > 0.25 || hwNos) && cb.onWakeAudio) {
        cb.onWakeAudio();
      }

      // Edge-triggered discrete actions (skipped while modal is open / rebinding)
      if (!modalOpen) {
        const shiftUp = evalActionRaw(b.shiftUp, primaryGp, prof, gps, false) > 0.5;
        const shiftDown = evalActionRaw(b.shiftDown, primaryGp, prof, gps, false) > 0.5;
        const neutralBtn = evalActionRaw(b.neutral, primaryGp, prof, gps, false) > 0.5;
        const toggleTrans = evalActionRaw(b.toggleTrans, primaryGp, prof, gps, false) > 0.5;
        const camBtn = evalActionRaw(b.camera, primaryGp, prof, gps, false) > 0.5;
        const mirBtn = evalActionRaw(b.mirrors, primaryGp, prof, gps, false) > 0.5;
        const showBtn = evalActionRaw(b.showroom, primaryGp, prof, gps, false) > 0.5;
        const pauseBtn = evalActionRaw(b.pause, primaryGp, prof, gps, false) > 0.5;

        const isConfirm = primaryGp.mapping === 'standard'
          ? !!(primaryGp.buttons[0] && primaryGp.buttons[0].pressed)
          : hwNos;
        const isBack = primaryGp.mapping === 'standard'
          ? !!(primaryGp.buttons[1] && primaryGp.buttons[1].pressed)
          : hwHb;
        const isCustom = primaryGp.mapping === 'standard'
          ? !!(primaryGp.buttons[2] && primaryGp.buttons[2].pressed)
          : (evalActionRaw(b.toggleTrans, primaryGp, prof, gps, false) > 0.5);
        const isMode = primaryGp.mapping === 'standard'
          ? !!(primaryGp.buttons[3] && primaryGp.buttons[3].pressed)
          : (evalActionRaw(b.camera, primaryGp, prof, gps, false) > 0.5);

        const navLeft = hwSteer < -0.55 || btnLeft < 0 || (primaryGp.mapping === 'standard' && !!(primaryGp.buttons[14] && primaryGp.buttons[14].pressed));
        const navRight = hwSteer > 0.55 || btnRight > 0 || (primaryGp.mapping === 'standard' && !!(primaryGp.buttons[15] && primaryGp.buttons[15].pressed));
        const stickY = (primaryGp.axes && typeof primaryGp.axes[1] === 'number') ? primaryGp.axes[1] : 0;
        const navUp = stickY < -0.55 || (primaryGp.mapping === 'standard' && !!(primaryGp.buttons[12] && primaryGp.buttons[12].pressed));
        const navDown = stickY > 0.55 || (primaryGp.mapping === 'standard' && !!(primaryGp.buttons[13] && primaryGp.buttons[13].pressed));

        const REPEAT = 0.26;

        if (uiLockoutTimer > 0) {
          // Sync edge latches cleanly during modal-close / state-change lockout without firing actions
          prevPressed.shiftUp = shiftUp;
          prevPressed.shiftDown = shiftDown;
          prevPressed.neutral = neutralBtn;
          prevPressed.toggleTrans = toggleTrans;
          prevPressed.camera = camBtn;
          prevPressed.mirrors = mirBtn;
          prevPressed.showroom = showBtn;
          prevPressed.pause = pauseBtn;
          prevUi.confirm = isConfirm;
          prevUi.back = isBack;
          prevUi.custom = isCustom;
          prevUi.mode = isMode;
          uiTimers.left = 0;
          uiTimers.right = 0;
          uiTimers.up = 0;
          uiTimers.down = 0;
        } else if (gameState === 'playing') {
          if (isEdge('shiftUp', shiftUp) && cb.onShiftUp) cb.onShiftUp();
          if (isEdge('shiftDown', shiftDown) && cb.onShiftDown) cb.onShiftDown();
          if (isEdge('neutral', neutralBtn) && cb.onNeutral) cb.onNeutral();
          if (isEdge('toggleTrans', toggleTrans) && cb.onToggleTrans) cb.onToggleTrans();
          if (isEdge('camera', camBtn) && cb.onCamera) cb.onCamera();
          if (isEdge('mirrors', mirBtn) && cb.onMirrors) cb.onMirrors();
          if (isEdge('showroom', showBtn) && cb.onShowroom) cb.onShowroom();
          if (isEdge('pause', pauseBtn) && cb.onPause) cb.onPause();
          prevUi.confirm = isConfirm;
          prevUi.back = isBack;
          prevUi.custom = isCustom;
          prevUi.mode = isMode;
        } else if (gameState === 'garage') {
          uiTimers.left = Math.max(0, uiTimers.left - dt);
          uiTimers.right = Math.max(0, uiTimers.right - dt);
          if (navLeft && uiTimers.left <= 0) { uiTimers.left = REPEAT; if (cb.onUiLeft) cb.onUiLeft(); }
          else if (!navLeft) uiTimers.left = 0;
          if (navRight && uiTimers.right <= 0) { uiTimers.right = REPEAT; if (cb.onUiRight) cb.onUiRight(); }
          else if (!navRight) uiTimers.right = 0;

          if (isConfirm && !prevUi.confirm && cb.onUiConfirm) cb.onUiConfirm();
          if (isBack && !prevUi.back && cb.onUiBack) cb.onUiBack();
          if (isCustom && !prevUi.custom && cb.onUiCustom) cb.onUiCustom();
          if (isMode && !prevUi.mode && cb.onUiMode) cb.onUiMode();
          if (isEdge('pause', pauseBtn) && cb.onUiConfirm) cb.onUiConfirm();

          prevUi.confirm = isConfirm;
          prevUi.back = isBack;
          prevUi.custom = isCustom;
          prevUi.mode = isMode;
          prevPressed.shiftUp = shiftUp;
          prevPressed.shiftDown = shiftDown;
          prevPressed.neutral = neutralBtn;
          prevPressed.toggleTrans = toggleTrans;
          prevPressed.camera = camBtn;
          prevPressed.mirrors = mirBtn;
          prevPressed.showroom = showBtn;
        } else if (gameState === 'paused') {
          uiTimers.up = Math.max(0, uiTimers.up - dt);
          uiTimers.down = Math.max(0, uiTimers.down - dt);
          if (navUp && uiTimers.up <= 0) { uiTimers.up = REPEAT; if (cb.onUiUp) cb.onUiUp(); }
          else if (!navUp) uiTimers.up = 0;
          if (navDown && uiTimers.down <= 0) { uiTimers.down = REPEAT; if (cb.onUiDown) cb.onUiDown(); }
          else if (!navDown) uiTimers.down = 0;

          if (isConfirm && !prevUi.confirm && cb.onUiConfirm) cb.onUiConfirm();
          if ((isBack && !prevUi.back) && cb.onUiBack) cb.onUiBack();
          if (isEdge('pause', pauseBtn) && cb.onPause) cb.onPause();

          prevUi.confirm = isConfirm;
          prevUi.back = isBack;
          prevUi.custom = isCustom;
          prevUi.mode = isMode;
        }
      }
    }

    // Gather Virtual Joystick inputs
    let vSteer = 0, vThr = 0, vBrk = 0, vNos = false, vHb = false;
    if (settings.virtualMode !== 'off' && gameState === 'playing' && !modalOpen) {
      vSteer = shapeAxis(vInput.stickX, 0.06, 1.25, 1.0);
      if (settings.virtualMode === 'single') {
        vThr = shapeTrigger(Math.max(0, -vInput.stickY), 0.08);
        vBrk = shapeTrigger(Math.max(0, vInput.stickY), 0.08);
      } else {
        vThr = vInput.gas;
        vBrk = vInput.brake;
      }
      vNos = vInput.nos;
      vHb = vInput.handbrake;
    }

    // Combine physical + virtual joystick
    const steer = clamp(hwSteer + vSteer, -1, 1);
    const throttle = Math.max(hwThrottle, vThr);
    const brake = Math.max(hwBrake, vBrk);
    const nos = hwNos || vNos;
    const handbrake = hwHb || vHb;

    lastState = {
      steer,
      throttle,
      brake,
      handbrake,
      nos,
      lookX: hwLookX,
      lookY: hwLookY,
      source: primaryGp ? 'gamepad' : (settings.virtualMode !== 'off' ? 'virtual' : 'none'),
      deviceName: primaryGp ? detectControllerFamily(primaryGp).shortName : '',
      connected: connectedCount > 0,
      virtualActive: settings.virtualMode !== 'off'
    };

    // Refresh per-slot snapshots for delta-based auto-switch next frame
    for (let i = 0; i < Math.max(gps.length, prevSlotSnapshots.length); i++) {
      prevSlotSnapshots[i] = gps[i] ? snapshotSlot(gps[i]) : null;
    }

    if (modalOpen) updateModalTelemetry(gps, lastState);
    return lastState;
  }

  // Initial sync on next tick so UI buttons reflect saved virtual joystick preference immediately
  if (typeof document !== 'undefined') {
    setTimeout(() => notifyConnection(pollRawGamepads(), true), 0);
  }

  return {
    update,
    getState: () => lastState,
    openModal,
    closeModal,
    isModalOpen: () => modalOpen,
    handleEscape,
    isLearning: () => !!learningAction,
    rumble,
    syncVirtualVisibility,
    getVirtualMode: () => settings.virtualMode,
    setVirtualMode: mode => {
      if (mode === 'off' || mode === 'dual' || mode === 'single') {
        settings.virtualMode = mode;
        saveSettings();
        notifyConnection(pollRawGamepads(), true);
        if (cb.onVirtualModeChange) cb.onVirtualModeChange(mode);
      }
    }
  };
}
