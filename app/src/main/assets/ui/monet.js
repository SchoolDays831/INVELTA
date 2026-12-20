/* =====================================================================
   INVELTA - Monet 动态调色引擎 (monet.js)
   ---------------------------------------------------------------------
   纯前端、零依赖、ES5 语法兼容（不依赖 ES6 新增的数学 API）。
   浏览器中挂到 window.DshMonet，Node 中同时支持 module.exports。

   入口：
     DshMonet.DEFAULT_SEED          默认种子 #8b7cf6（暮光紫）
     DshMonet.DEFAULT_PALETTE_NAME  默认色名 "暮光紫"
     DshMonet.buildPalette(seed)     -> { seed, name, vars, contrast, meta }
     DshMonet.pickSeedFromPixels(pixels, width, height) -> "#rrggbb"
     DshMonet.seedFromDataURL(dataUrl, callback)  浏览器 canvas 取色
     DshMonet.seedFromFile(file, callback)        浏览器 File / Blob 取色
     DshMonet.pickSeedFromDataURL(dataUrl)        Promise 封装
     DshMonet.pickSeedFromFile(file)              Promise 封装
     DshMonet.applyPalette(seedOrPalette, target) 写入 CSS 自定义属性
     DshMonet.toCssText(seedOrPalette, selector)  生成 CSS 文本
     DshMonet.contrastRatio(a, b) / relativeLuminance(color)  WCAG 工具

   回调约定：
     seedFromDataURL / seedFromFile 使用 Node 风格回调：
       成功 cb(null, "#rrggbb")，失败 cb(Error)。回调只会触发一次。
     Promise 封装在缺少 Promise 的环境中会抛出明确错误，核心接口不依赖 Promise。

   颜色体系：
     以 sRGB -> OKLab -> OKLCH 的感知均匀空间做纯数学生成。深色中性底
     (L 约 0.175 / 0.212 / 0.256) 带种子色相；强调色明亮柔和（彩度封顶
     0.165，避免荧光）；次级 / 三级极光色相分别 +40 度、-48 度旋转；
     文字、强调色、用户气泡、light 主题的关键前景 / 背景组合在生成后
     用 WCAG 2.x 相对亮度公式做对比度校准，保证 >= 4.5:1。

   变量分组（完整清单见 buildPalette 返回的 vars）：
     底色          --m-bg, --m-bg-2, --m-bg-3, --m-bg-rgb, --m-bg-2-rgb, --m-bg-3-rgb
     文字          --m-text, --m-text-soft, --m-muted, --m-faint
     强调          --m-accent, --m-accent-hi, --m-accent-lo, --m-accent-ink,
                   --m-accent-soft, --m-accent-glow, --m-accent-rgb
     极光          --m-aurora-1, --m-aurora-2, --m-aurora-3 (rgba, 低彩度)
     表面与半透明层 --m-surface, --m-surface-2, --m-line, --m-line-strong,
                   --m-glass, --m-glass-strong, --m-in-bubble, --m-input-bg
     用户气泡      --m-user-1, --m-user-2, --m-user-3, --m-user-line, --m-user-ink
     等高线 / 动效 --m-contour-1..4, --m-flow (亮色 hex), --m-scan (rgba)
     语义          --m-danger, --m-danger-soft
     选中胶囊      --m-mode-hi, --m-mode-mid, --m-mode-lo, --m-thumb-1..3
     light 主题    --m-light-bg, --m-light-bg-2, --m-light-text, --m-light-text-soft,
                   --m-light-muted, --m-light-surface, --m-light-surface-2,
                   --m-light-line, --m-light-line-strong, --m-light-accent,
                   --m-light-accent-hi, --m-light-accent-ink, --m-light-accent-soft,
                   --m-light-bubble, --m-light-bubble-2, --m-light-bubble-ink,
                   --m-light-bubble-line, --m-light-danger

   对比度约定（buildPalette 的 contrast 字段给出实际值，测试逐项复核）：
     --m-text / --m-text-soft / --m-muted / --m-faint 对三级深色底均 >= 4.5
     --m-accent / --m-accent-hi / --m-accent-lo 对三级深色底均 >= 4.5
     --m-accent-ink 对 --m-accent / accent-hi / accent-lo 及 mode / user 亮色 >= 4.5
     --m-user-ink 对三级用户气泡 >= 4.5
     --m-danger 对 --m-bg-3 >= 4.5
     --m-light-text / --m-light-muted / --m-light-accent 对 light 底 >= 4.5
     --m-light-accent-ink 对 --m-light-accent >= 4.5
     --m-light-bubble-ink 对两级 light 气泡 >= 4.5
   说明：--m-light-accent-hi 是装饰性高光 / hover 色，不承诺作为正文颜色达标；
         --m-surface / --m-line 等半透明层按视觉层次使用，不参与正文对比度承诺。
   ===================================================================== */

(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DshMonet = api;
  }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function () {
  "use strict";

  var VERSION = "1.0.0";
  var DEFAULT_SEED = "#8b7cf6";
  var DEFAULT_PALETTE_NAME = "暮光紫";
  var NEUTRAL_CHROMA_LIMIT = 0.012;
  var PICK_HUE_BINS = 24;
  var PICK_LIGHT_BINS = 3;
  var PICK_MAX_SAMPLES = 30000;
  var CANVAS_SIZE = 48;
  var SEED_PATTERN = /^#?(?:[0-9a-f]{3}|[0-9a-f]{6})$/;
  var hasOwn = Object.prototype.hasOwnProperty;

  /* ------------------------------------------------------------------
     1. 基础数学与 sRGB / OKLab / OKLCH 转换
     ------------------------------------------------------------------ */

  function clamp(value, low, high) {
    if (value < low) return low;
    if (value > high) return high;
    return value;
  }

  function roundTo(value, digits) {
    var factor = Math.pow(10, digits);
    return Math.round(value * factor) / factor;
  }

  function wrapHue(hue) {
    var result = hue % 360;
    if (result < 0) result += 360;
    return result;
  }

  function pad2(value) {
    var text = value.toString(16);
    return text.length < 2 ? "0" + text : text;
  }

  function cbrt(value) {
    if (value === 0) return 0;
    return value < 0 ? -Math.pow(-value, 1 / 3) : Math.pow(value, 1 / 3);
  }

  function srgbToLinear(channel) {
    if (channel <= 0.04045) return channel / 12.92;
    return Math.pow((channel + 0.055) / 1.055, 2.4);
  }

  function linearToSrgb(channel) {
    if (channel <= 0.0031308) return channel * 12.92;
    return 1.055 * Math.pow(channel, 1 / 2.4) - 0.055;
  }

  function cleanSeedString(value) {
    if (typeof value !== "string") return null;
    return value.replace(/^\s+|\s+$/g, "").toLowerCase();
  }

  function isValidSeed(value) {
    var text = cleanSeedString(value);
    return text !== null && SEED_PATTERN.test(text);
  }

  function normalizeSeed(value) {
    var text = cleanSeedString(value);
    if (text === null || !SEED_PATTERN.test(text)) return DEFAULT_SEED;
    if (text.charAt(0) === "#") text = text.slice(1);
    if (text.length === 3) {
      text = text.charAt(0) + text.charAt(0) +
        text.charAt(1) + text.charAt(1) +
        text.charAt(2) + text.charAt(2);
    }
    return "#" + text;
  }

  function hexToRgbBytes(hex) {
    var normalized = normalizeSeed(hex).slice(1);
    return [
      parseInt(normalized.slice(0, 2), 16),
      parseInt(normalized.slice(2, 4), 16),
      parseInt(normalized.slice(4, 6), 16)
    ];
  }

  function hexToRgb01(hex) {
    var bytes = hexToRgbBytes(hex);
    return [bytes[0] / 255, bytes[1] / 255, bytes[2] / 255];
  }

  function rgbBytesToHex(red, green, blue) {
    return "#" +
      pad2(Math.round(clamp(red, 0, 255))) +
      pad2(Math.round(clamp(green, 0, 255))) +
      pad2(Math.round(clamp(blue, 0, 255)));
  }

  function rgb01ToHex(rgb) {
    return rgbBytesToHex(rgb[0] * 255, rgb[1] * 255, rgb[2] * 255);
  }

  function linearRgbToOklab(red, green, blue) {
    var l = 0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue;
    var m = 0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue;
    var s = 0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue;
    var lRoot = cbrt(l);
    var mRoot = cbrt(m);
    var sRoot = cbrt(s);
    return [
      0.2104542553 * lRoot + 0.7936177850 * mRoot - 0.0040720468 * sRoot,
      1.9779984951 * lRoot - 2.4285922050 * mRoot + 0.4505937099 * sRoot,
      0.0259040371 * lRoot + 0.7827717662 * mRoot - 0.8086757660 * sRoot
    ];
  }

  function rgbBytesToOklab(red, green, blue) {
    return linearRgbToOklab(
      srgbToLinear(clamp(red, 0, 255) / 255),
      srgbToLinear(clamp(green, 0, 255) / 255),
      srgbToLinear(clamp(blue, 0, 255) / 255)
    );
  }

  function oklabToLinearRgb(lightness, a, b) {
    var lRoot = lightness + 0.3963377774 * a + 0.2158037573 * b;
    var mRoot = lightness - 0.1055613458 * a - 0.0638541728 * b;
    var sRoot = lightness - 0.0894841775 * a - 1.2914855480 * b;
    var l = lRoot * lRoot * lRoot;
    var m = mRoot * mRoot * mRoot;
    var s = sRoot * sRoot * sRoot;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ];
  }

  function linearInGamut(linear) {
    return linear[0] >= -0.0001 && linear[0] <= 1.0001 &&
      linear[1] >= -0.0001 && linear[1] <= 1.0001 &&
      linear[2] >= -0.0001 && linear[2] <= 1.0001;
  }

  /* OKLCH -> sRGB。超出 sRGB 色域时固定亮度与色相、二分降低彩度。 */
  function oklchToRgb01(lightness, chroma, hue) {
    var L = clamp(lightness, 0.0001, 0.9999);
    var C = chroma < 0 ? 0 : chroma;
    var radians = hue * Math.PI / 180;
    var a = Math.cos(radians) * C;
    var b = Math.sin(radians) * C;
    var linear = oklabToLinearRgb(L, a, b);
    var index;
    if (!linearInGamut(linear) && C > 0) {
      var low = 0;
      var high = C;
      var middle;
      var factor;
      var trial;
      for (index = 0; index < 24; index++) {
        middle = (low + high) / 2;
        factor = middle / C;
        trial = oklabToLinearRgb(L, a * factor, b * factor);
        if (linearInGamut(trial)) low = middle;
        else high = middle;
      }
      factor = low / C;
      linear = oklabToLinearRgb(L, a * factor, b * factor);
    }
    return [
      linearToSrgb(clamp(linear[0], 0, 1)),
      linearToSrgb(clamp(linear[1], 0, 1)),
      linearToSrgb(clamp(linear[2], 0, 1))
    ];
  }

  function oklchHex(lightness, chroma, hue) {
    return rgb01ToHex(oklchToRgb01(lightness, chroma, hue));
  }

  function rgbBytesToOklch(red, green, blue) {
    var lab = rgbBytesToOklab(red, green, blue);
    return {
      l: lab[0],
      c: Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]),
      h: wrapHue(Math.atan2(lab[2], lab[1]) * 180 / Math.PI)
    };
  }

  function hexToOklch(hex) {
    var bytes = hexToRgbBytes(hex);
    return rgbBytesToOklch(bytes[0], bytes[1], bytes[2]);
  }

  /* 导出的诊断工具：输入 0..255 的 r,g,b；返回 OKLCH（数值四舍五入）。 */
  function rgbToOklch(red, green, blue) {
    var lab = rgbBytesToOklab(
      clamp(Number(red) || 0, 0, 255),
      clamp(Number(green) || 0, 0, 255),
      clamp(Number(blue) || 0, 0, 255)
    );
    return {
      l: roundTo(lab[0], 4),
      c: roundTo(Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]), 4),
      h: roundTo(wrapHue(Math.atan2(lab[2], lab[1]) * 180 / Math.PI), 2)
    };
  }

  /* ------------------------------------------------------------------
     2. WCAG 对比度与对比度校准
     ------------------------------------------------------------------ */

  /* 接受 #rgb / #rrggbb，或 [r,g,b]（0..255 或 0..1），或 {r,g,b}。 */
  function colorToRgb01(color) {
    if (typeof color === "string") return hexToRgb01(color);
    if (color && typeof color === "object") {
      var red;
      var green;
      var blue;
      if (typeof color.length === "number" && color.length >= 3) {
        red = color[0];
        green = color[1];
        blue = color[2];
      } else if (color.r !== undefined) {
        red = color.r;
        green = color.g;
        blue = color.b;
      }
      if (red !== undefined && green !== undefined && blue !== undefined) {
        var scale = (red > 1 || green > 1 || blue > 1) ? 255 : 1;
        return [
          clamp(Number(red) / scale, 0, 1) || 0,
          clamp(Number(green) / scale, 0, 1) || 0,
          clamp(Number(blue) / scale, 0, 1) || 0
        ];
      }
    }
    return hexToRgb01(DEFAULT_SEED);
  }

  function relativeLuminance(color) {
    var rgb = colorToRgb01(color);
    return 0.2126 * srgbToLinear(rgb[0]) +
      0.7152 * srgbToLinear(rgb[1]) +
      0.0722 * srgbToLinear(rgb[2]);
  }

  function contrastRatio(first, second) {
    var firstLuminance = relativeLuminance(first);
    var secondLuminance = relativeLuminance(second);
    var high = Math.max(firstLuminance, secondLuminance);
    var low = Math.min(firstLuminance, secondLuminance);
    return (high + 0.05) / (low + 0.05);
  }

  function meetsAll(hex, backgrounds, target) {
    for (var index = 0; index < backgrounds.length; index++) {
      if (contrastRatio(hex, backgrounds[index]) < target) return false;
    }
    return true;
  }

  /*
     从指定 OKLCH 出发：若对比度不足，direction 为 1 时向白提亮，
     为 -1 时向黑压暗，直到同时满足所有背景的 target。
     返回 { hex, l }，l 是实际使用的亮度，便于派生相邻色。
  */
  function findContrastColor(lightness, chroma, hue, backgrounds, target, direction) {
    var start = clamp(lightness, 0.0001, 0.9999);
    var hex = oklchHex(start, chroma, hue);
    var index;
    var currentL;
    var candidate;
    if (meetsAll(hex, backgrounds, target)) {
      return { hex: hex, l: start };
    }
    for (index = 1; index <= 96; index++) {
      if (direction > 0) {
        currentL = start + (0.997 - start) * (index / 96);
      } else {
        currentL = start * (1 - index / 96);
      }
      candidate = oklchHex(currentL, chroma, hue);
      if (meetsAll(candidate, backgrounds, target)) {
        return { hex: candidate, l: currentL };
      }
    }
    if (direction > 0) return { hex: "#ffffff", l: 1 };
    return { hex: "#000000", l: 0 };
  }

  /* ------------------------------------------------------------------
     3. 色名与色相家族
     ------------------------------------------------------------------ */

  var HUE_NAMES = [
    { end: 24, name: "玫瑰红" },
    { end: 50, name: "蜜桃橙" },
    { end: 80, name: "琥珀金" },
    { end: 115, name: "银杏黄" },
    { end: 155, name: "苔原绿" },
    { end: 190, name: "薄荷青" },
    { end: 225, name: "松石蓝" },
    { end: 250, name: "湖海蓝" },
    { end: 280, name: "星海蓝" },
    { end: 310, name: "暮光紫" },
    { end: 340, name: "鸢尾紫" },
    { end: 360, name: "玫瑰红" }
  ];

  function nameForHue(hue) {
    var normalized = wrapHue(hue);
    for (var index = 0; index < HUE_NAMES.length; index++) {
      if (normalized < HUE_NAMES[index].end) return HUE_NAMES[index].name;
    }
    return DEFAULT_PALETTE_NAME;
  }

  var DEFAULT_HUE = hexToOklch(DEFAULT_SEED).h;

  function paletteName(seedHex) {
    var info = hexToOklch(normalizeSeed(seedHex));
    return nameForHue(info.c < NEUTRAL_CHROMA_LIMIT ? DEFAULT_HUE : info.h);
  }

  /* ------------------------------------------------------------------
     4. 调色板生成
     ------------------------------------------------------------------ */

  function formatAlpha(alpha) {
    return String(Math.round(clamp(alpha, 0, 1) * 100) / 100);
  }

  function rgba(hex, alpha) {
    var bytes = hexToRgbBytes(hex);
    return "rgba(" + bytes[0] + ", " + bytes[1] + ", " + bytes[2] + ", " + formatAlpha(alpha) + ")";
  }

  function rgbCsv(hex) {
    var bytes = hexToRgbBytes(hex);
    return bytes[0] + ", " + bytes[1] + ", " + bytes[2];
  }

  var CONTRAST_TARGETS = {
    text: 12.0,
    textSoft: 8.5,
    muted: 6.0,
    faint: 4.6,
    accent: 5.2,
    accentHi: 6.0,
    accentLo: 4.8,
    inkOnFills: 5.0,
    danger: 5.2,
    lightText: 11.0,
    lightTextSoft: 7.5,
    lightMuted: 4.7,
    lightAccent: 4.8,
    lightBubbleInk: 5.0,
    lightDanger: 5.0
  };

  function buildPalette(seedHex) {
    var seed = normalizeSeed(seedHex);
    var seedInfo = hexToOklch(seed);
    var neutralFallback = seedInfo.c < NEUTRAL_CHROMA_LIMIT;
    var hue = neutralFallback ? DEFAULT_HUE : seedInfo.h;
    var seedChroma = seedInfo.c;

    /* ---- 深色底：带种子色相的近中性暗色，三级递增 ---- */
    var bg = oklchHex(0.175, 0.024, hue);
    var bg2 = oklchHex(0.212, 0.028, hue);
    var bg3 = oklchHex(0.256, 0.032, hue);
    var darkBgs = [bg, bg2, bg3];

    /* ---- 文字：暖白到灰紫的四级层次，全部对最亮底 bg3 校准 ---- */
    var text = findContrastColor(0.965, 0.012, hue, darkBgs, CONTRAST_TARGETS.text, 1).hex;
    var textSoft = findContrastColor(0.885, 0.020, hue, darkBgs, CONTRAST_TARGETS.textSoft, 1).hex;
    var muted = findContrastColor(0.785, 0.030, hue, darkBgs, CONTRAST_TARGETS.muted, 1).hex;
    var faint = findContrastColor(0.690, 0.034, hue, darkBgs, CONTRAST_TARGETS.faint, 1).hex;

    /* ---- 强调色：主色柔和明亮，彩度封顶，避免荧光感 ---- */
    var accentChroma = clamp(seedChroma * 0.88, 0.09, 0.165);
    var accent = findContrastColor(0.790, accentChroma, hue, darkBgs, CONTRAST_TARGETS.accent, 1).hex;
    var accentHi = findContrastColor(0.875, accentChroma * 0.86, wrapHue(hue + 6), darkBgs, CONTRAST_TARGETS.accentHi, 1).hex;
    var accentLo = findContrastColor(0.700, accentChroma * 0.95, wrapHue(hue - 6), darkBgs, CONTRAST_TARGETS.accentLo, 1).hex;

    /* ---- 选中胶囊 / 滑块：近白 -> 浅粉彩 -> 亮主色 的三档渐变 ---- */
    var modeHi = oklchHex(0.958, clamp(accentChroma * 0.22, 0.020, 0.038), wrapHue(hue + 2));
    var modeMid = oklchHex(0.885, clamp(accentChroma * 0.42, 0.040, 0.075), hue);
    var modeLo = oklchHex(0.805, clamp(accentChroma * 0.84, 0.075, 0.145), hue);

    /* ---- 用户气泡：亮色渐变三档（左浅右深，色相轻微漂移） ---- */
    var user1 = oklchHex(0.915, clamp(accentChroma * 0.42, 0.045, 0.080), wrapHue(hue - 10));
    var user2 = oklchHex(0.865, clamp(accentChroma * 0.58, 0.060, 0.105), wrapHue(hue + 4));
    var user3 = oklchHex(0.815, clamp(accentChroma * 0.74, 0.075, 0.130), wrapHue(hue + 16));

    /*
       深色墨色：用于 accent、accent 渐变、mode 胶囊、用户气泡上的文字。
       一次性对全部亮色填充做校准（最暗的 accent-lo 通常是最严格的一档）。
    */
    var inkFills = [accent, accentHi, accentLo, modeHi, modeMid, modeLo, user1, user2, user3];
    var ink = findContrastColor(0.170, 0.040, hue, inkFills, CONTRAST_TARGETS.inkOnFills, -1).hex;

    /* ---- 语义危险色：偏暖珊瑚红，与种子色相解耦以保持警示语义 ---- */
    var danger = findContrastColor(0.720, 0.165, 22, darkBgs, CONTRAST_TARGETS.danger, 1).hex;

    /* ---- 表面 / 半透明层 / 等高线 / 动效用色 ---- */
    var tint = oklchHex(0.900, 0.040, hue);
    var contourTint = oklchHex(0.860, 0.050, hue);
    var deep = oklchHex(0.170, 0.022, hue);
    var flow = oklchHex(0.930, 0.040, hue);

    /* ---- 极光：三种低彩度、柔和透明度的和谐色相（主相 / +40 / -48） ---- */
    var aurora1 = oklchHex(0.640, clamp(seedChroma * 0.68, 0.085, 0.125), hue);
    var aurora2 = oklchHex(0.600, clamp(seedChroma * 0.62, 0.085, 0.120), wrapHue(hue + 40));
    var aurora3 = oklchHex(0.570, clamp(seedChroma * 0.55, 0.075, 0.110), wrapHue(hue - 48));

    /* ---- light 主题：浅色底 + 深主色，对比度同一套 WCAG 校准 ---- */
    var lightBg = oklchHex(0.970, 0.012, hue);
    var lightBg2 = oklchHex(0.935, 0.018, hue);
    var lightBgs = [lightBg, lightBg2];
    var lightText = findContrastColor(0.220, 0.024, hue, lightBgs, CONTRAST_TARGETS.lightText, -1).hex;
    var lightTextSoft = findContrastColor(0.360, 0.025, hue, lightBgs, CONTRAST_TARGETS.lightTextSoft, -1).hex;
    var lightMuted = findContrastColor(0.480, 0.030, hue, lightBgs, CONTRAST_TARGETS.lightMuted, -1).hex;
    var lightAccentChroma = clamp(seedChroma * 0.95, 0.090, 0.160);
    var lightAccentInfo = findContrastColor(0.550, lightAccentChroma, hue, lightBgs, CONTRAST_TARGETS.lightAccent, -1);
    var lightAccent = lightAccentInfo.hex;
    var lightAccentHi = oklchHex(
      Math.min(0.690, lightAccentInfo.l + 0.105),
      lightAccentChroma * 0.90,
      hue
    );
    var lightBubble = oklchHex(0.910, clamp(accentChroma * 0.32, 0.045, 0.060), hue);
    var lightBubble2 = oklchHex(0.870, clamp(accentChroma * 0.46, 0.060, 0.085), wrapHue(hue + 8));
    var lightBubbleInk = findContrastColor(0.200, 0.025, hue, [lightBubble, lightBubble2], CONTRAST_TARGETS.lightBubbleInk, -1).hex;
    var lightDanger = findContrastColor(0.500, 0.190, 22, lightBgs, CONTRAST_TARGETS.lightDanger, -1).hex;
    var lightTint = oklchHex(0.992, 0.006, hue);
    var lightLine = oklchHex(0.300, 0.030, hue);

    /* ---- 输出 CSS 变量（顺序：底 -> 字 -> 强调 -> 表面 -> 气泡 -> 动效 -> 语义 -> 胶囊 -> light） ---- */
    var vars = {
      "--m-seed": seed,

      "--m-bg": bg,
      "--m-bg-2": bg2,
      "--m-bg-3": bg3,
      "--m-bg-rgb": rgbCsv(bg),
      "--m-bg-2-rgb": rgbCsv(bg2),
      "--m-bg-3-rgb": rgbCsv(bg3),

      "--m-text": text,
      "--m-text-soft": textSoft,
      "--m-muted": muted,
      "--m-faint": faint,

      "--m-accent": accent,
      "--m-accent-hi": accentHi,
      "--m-accent-lo": accentLo,
      "--m-accent-ink": ink,
      "--m-accent-soft": rgba(accent, 0.16),
      "--m-accent-glow": rgba(accentHi, 0.42),
      "--m-accent-rgb": rgbCsv(accent),

      "--m-aurora-1": rgba(aurora1, 0.30),
      "--m-aurora-2": rgba(aurora2, 0.24),
      "--m-aurora-3": rgba(aurora3, 0.20),

      "--m-surface": rgba(tint, 0.070),
      "--m-surface-2": rgba(tint, 0.045),
      "--m-line": rgba(tint, 0.130),
      "--m-line-strong": rgba(tint, 0.260),
      "--m-glass": rgba(tint, 0.085),
      "--m-glass-strong": rgba(tint, 0.150),
      "--m-in-bubble": rgba(deep, 0.680),
      "--m-input-bg": rgba(deep, 0.480),

      "--m-user-1": user1,
      "--m-user-2": user2,
      "--m-user-3": user3,
      "--m-user-line": rgba(accentHi, 0.580),
      "--m-user-ink": ink,

      "--m-contour-1": rgba(contourTint, 0.120),
      "--m-contour-2": rgba(contourTint, 0.190),
      "--m-contour-3": rgba(contourTint, 0.270),
      "--m-contour-4": rgba(contourTint, 0.380),
      "--m-flow": flow,
      "--m-scan": rgba(accentHi, 0.140),

      "--m-danger": danger,
      "--m-danger-soft": rgba(danger, 0.160),

      "--m-mode-hi": modeHi,
      "--m-mode-mid": modeMid,
      "--m-mode-lo": modeLo,
      "--m-thumb-1": modeHi,
      "--m-thumb-2": modeMid,
      "--m-thumb-3": modeLo,

      "--m-light-bg": lightBg,
      "--m-light-bg-2": lightBg2,
      "--m-light-text": lightText,
      "--m-light-text-soft": lightTextSoft,
      "--m-light-muted": lightMuted,
      "--m-light-surface": rgba(lightTint, 0.720),
      "--m-light-surface-2": rgba(lightTint, 0.460),
      "--m-light-line": rgba(lightLine, 0.100),
      "--m-light-line-strong": rgba(lightLine, 0.200),
      "--m-light-accent": lightAccent,
      "--m-light-accent-hi": lightAccentHi,
      "--m-light-accent-ink": "#ffffff",
      "--m-light-accent-soft": rgba(lightAccent, 0.120),
      "--m-light-bubble": lightBubble,
      "--m-light-bubble-2": lightBubble2,
      "--m-light-bubble-ink": lightBubbleInk,
      "--m-light-bubble-line": rgba(lightAccent, 0.220),
      "--m-light-danger": lightDanger
    };

    /* ---- 实际 WCAG 对比度（保留两位小数，供 UI 展示与测试复核） ---- */
    var contrast = {
      textOnBg: roundTo(contrastRatio(text, bg), 2),
      textOnBg2: roundTo(contrastRatio(text, bg2), 2),
      textOnBg3: roundTo(contrastRatio(text, bg3), 2),
      textSoftOnBg3: roundTo(contrastRatio(textSoft, bg3), 2),
      mutedOnBg3: roundTo(contrastRatio(muted, bg3), 2),
      faintOnBg3: roundTo(contrastRatio(faint, bg3), 2),
      accentOnBg: roundTo(contrastRatio(accent, bg), 2),
      accentOnBg2: roundTo(contrastRatio(accent, bg2), 2),
      accentOnBg3: roundTo(contrastRatio(accent, bg3), 2),
      accentHiOnBg3: roundTo(contrastRatio(accentHi, bg3), 2),
      accentLoOnBg3: roundTo(contrastRatio(accentLo, bg3), 2),
      accentInkOnAccent: roundTo(contrastRatio(ink, accent), 2),
      accentInkOnAccentHi: roundTo(contrastRatio(ink, accentHi), 2),
      accentInkOnAccentLo: roundTo(contrastRatio(ink, accentLo), 2),
      modeInkOnHi: roundTo(contrastRatio(ink, modeHi), 2),
      modeInkOnMid: roundTo(contrastRatio(ink, modeMid), 2),
      modeInkOnLo: roundTo(contrastRatio(ink, modeLo), 2),
      userInkOnUser1: roundTo(contrastRatio(ink, user1), 2),
      userInkOnUser2: roundTo(contrastRatio(ink, user2), 2),
      userInkOnUser3: roundTo(contrastRatio(ink, user3), 2),
      dangerOnBg3: roundTo(contrastRatio(danger, bg3), 2),
      lightTextOnLightBg: roundTo(contrastRatio(lightText, lightBg), 2),
      lightMutedOnLightBg2: roundTo(contrastRatio(lightMuted, lightBg2), 2),
      lightAccentOnLightBg: roundTo(contrastRatio(lightAccent, lightBg), 2),
      lightAccentOnLightBg2: roundTo(contrastRatio(lightAccent, lightBg2), 2),
      lightAccentInkOnLightAccent: roundTo(contrastRatio("#ffffff", lightAccent), 2),
      lightBubbleInkOnBubble: roundTo(contrastRatio(lightBubbleInk, lightBubble), 2),
      lightBubbleInkOnBubble2: roundTo(contrastRatio(lightBubbleInk, lightBubble2), 2),
      lightDangerOnLightBg2: roundTo(contrastRatio(lightDanger, lightBg2), 2)
    };

    var secondaryHue = wrapHue(hue + 40);
    var tertiaryHue = wrapHue(hue - 48);
    var meta = {
      hue: roundTo(hue, 1),
      chroma: roundTo(seedChroma, 3),
      lightness: roundTo(seedInfo.l, 3),
      neutralFallback: neutralFallback,
      isDefault: seed === DEFAULT_SEED,
      secondaryHue: roundTo(secondaryHue, 1),
      tertiaryHue: roundTo(tertiaryHue, 1)
    };

    return {
      seed: seed,
      name: nameForHue(hue),
      vars: vars,
      contrast: contrast,
      meta: meta
    };
  }

  /* ------------------------------------------------------------------
     5. 从 RGBA 像素中确定性地挑选种子色
        - 过滤透明、近白、近黑、近灰（低彩度）像素
        - 24 个色相桶 x 3 个明度桶的加权直方图
        - 权重偏好中等彩度与中间明度，压制荧光色
        - 在胜出桶内按 OKLab 加权平均，亮度/彩度软限幅后再转 hex
     ------------------------------------------------------------------ */

  function pickChromaWeight(chroma) {
    if (chroma < 0.08) return 0.45 + (chroma / 0.08) * 0.55;
    if (chroma <= 0.19) return 1;
    if (chroma <= 0.32) return 1 - ((chroma - 0.19) / 0.13) * 0.58;
    return 0.35;
  }

  function pickLightWeight(lightness) {
    var distance = Math.abs(lightness - 0.60) / 0.36;
    if (distance > 1) distance = 1;
    return 0.55 + 0.45 * (1 - distance);
  }

  function pickLightBin(lightness) {
    if (lightness < 0.455) return 0;
    if (lightness < 0.685) return 1;
    return 2;
  }

  function pickSeedFromPixels(pixels, width, height) {
    var data = pixels;
    var w = width;
    var h = height;
    /* 兼容直接传入 ImageData：pickSeedFromPixels(imageData) */
    if (pixels && typeof pixels === "object" && pixels.data &&
        (w === undefined || w === null) && (h === undefined || h === null)) {
      data = pixels.data;
      w = pixels.width;
      h = pixels.height;
    }
    w = Number(w);
    h = Number(h);
    if (!isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) return DEFAULT_SEED;
    w = Math.floor(w);
    h = Math.floor(h);
    if (!data || typeof data.length !== "number") return DEFAULT_SEED;
    var total = w * h;
    if (total <= 0 || data.length < total * 4) return DEFAULT_SEED;

    var bins = [];
    var index;
    for (index = 0; index < PICK_HUE_BINS * PICK_LIGHT_BINS; index++) bins[index] = 0;

    var step = Math.max(1, Math.ceil(total / PICK_MAX_SAMPLES));
    var offset;
    var red;
    var green;
    var blue;
    var maximum;
    var minimum;
    var delta;
    var color;
    var hueBin;
    var lightBin;
    var weight;

    /* 第一遍：加权直方图 */
    for (index = 0; index < total; index += step) {
      offset = index * 4;
      if (data[offset + 3] < 128) continue;
      red = Math.round(clamp(Number(data[offset]) || 0, 0, 255));
      green = Math.round(clamp(Number(data[offset + 1]) || 0, 0, 255));
      blue = Math.round(clamp(Number(data[offset + 2]) || 0, 0, 255));
      maximum = Math.max(red, green, blue);
      minimum = Math.min(red, green, blue);
      delta = maximum - minimum;
      /* 快速排除近黑 / 近白 / 近灰，再做 OKLCH 精确过滤 */
      if (maximum < 24) continue;
      if (minimum > 238 && delta < 24) continue;
      if (delta < 18) continue;
      color = rgbBytesToOklch(red, green, blue);
      if (color.l < 0.18 || color.l > 0.93 || color.c < 0.035) continue;
      hueBin = Math.floor(color.h / 15) % PICK_HUE_BINS;
      lightBin = pickLightBin(color.l);
      weight = pickChromaWeight(color.c) * pickLightWeight(color.l);
      bins[lightBin * PICK_HUE_BINS + hueBin] += weight;
    }

    var bestIndex = -1;
    var bestScore = 0;
    for (index = 0; index < bins.length; index++) {
      if (bins[index] > bestScore) {
        bestScore = bins[index];
        bestIndex = index;
      }
    }
    if (bestIndex < 0) return DEFAULT_SEED;

    var winningHueBin = bestIndex % PICK_HUE_BINS;
    var winningLightBin = Math.floor(bestIndex / PICK_HUE_BINS);

    /* 第二遍：只聚合胜出桶内的像素，按权重求 OKLab 均值 */
    var sumL = 0;
    var sumA = 0;
    var sumB = 0;
    var sumWeight = 0;
    var lab;
    for (index = 0; index < total; index += step) {
      offset = index * 4;
      if (data[offset + 3] < 128) continue;
      red = Math.round(clamp(Number(data[offset]) || 0, 0, 255));
      green = Math.round(clamp(Number(data[offset + 1]) || 0, 0, 255));
      blue = Math.round(clamp(Number(data[offset + 2]) || 0, 0, 255));
      maximum = Math.max(red, green, blue);
      minimum = Math.min(red, green, blue);
      delta = maximum - minimum;
      if (maximum < 24) continue;
      if (minimum > 238 && delta < 24) continue;
      if (delta < 18) continue;
      color = rgbBytesToOklch(red, green, blue);
      if (color.l < 0.18 || color.l > 0.93 || color.c < 0.035) continue;
      hueBin = Math.floor(color.h / 15) % PICK_HUE_BINS;
      lightBin = pickLightBin(color.l);
      if (hueBin !== winningHueBin || lightBin !== winningLightBin) continue;
      weight = pickChromaWeight(color.c) * pickLightWeight(color.l);
      lab = rgbBytesToOklab(red, green, blue);
      sumL += lab[0] * weight;
      sumA += lab[1] * weight;
      sumB += lab[2] * weight;
      sumWeight += weight;
    }
    if (!(sumWeight > 0)) return DEFAULT_SEED;

    var meanL = sumL / sumWeight;
    var meanA = sumA / sumWeight;
    var meanB = sumB / sumWeight;
    var meanChroma = Math.sqrt(meanA * meanA + meanB * meanB);
    if (!(meanChroma > 0.001)) return DEFAULT_SEED;
    var meanHue = wrapHue(Math.atan2(meanB, meanA) * 180 / Math.PI);

    /* 彩度 / 明度软限幅：保证种子是可用的中等饱和色，而不是荧光或灰 */
    meanL = clamp(meanL, 0.46, 0.76);
    meanChroma = clamp(meanChroma, 0.06, 0.17);
    return oklchHex(meanL, meanChroma, meanHue);
  }

  /* ------------------------------------------------------------------
     6. 浏览器端：canvas 缩小到 48x48 后取色
     ------------------------------------------------------------------ */

  function noop() {}

  function deferError(callback, message) {
    var error = new Error(message);
    if (typeof setTimeout === "function") {
      setTimeout(function () { callback(error); }, 0);
    } else {
      callback(error);
    }
  }

  function loadImageSource(source, callback) {
    if (typeof document === "undefined" || !document ||
        typeof document.createElement !== "function" || typeof Image === "undefined") {
      deferError(callback, "当前环境不支持 canvas 图片取色");
      return;
    }
    var image;
    try {
      image = new Image();
    } catch (createError) {
      deferError(callback, "当前环境无法创建图片对象");
      return;
    }
    var settled = false;
    function finish(error, seed) {
      if (settled) return;
      settled = true;
      image.onload = null;
      image.onerror = null;
      if (error) callback(error);
      else callback(null, seed);
    }

    image.onload = function () {
      var seed;
      try {
        var imageWidth = image.naturalWidth || image.width || 0;
        var imageHeight = image.naturalHeight || image.height || 0;
        if (!imageWidth || !imageHeight) throw new Error("图片尺寸无效");
        var size = CANVAS_SIZE;
        var canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        var context = canvas.getContext ? canvas.getContext("2d") : null;
        if (!context) throw new Error("无法创建 canvas 绘图上下文");
        context.clearRect(0, 0, size, size);
        /* 等比缩放并居中（contain），透明留边不会进入像素统计 */
        var scale = Math.min(size / imageWidth, size / imageHeight);
        var drawWidth = Math.max(1, Math.round(imageWidth * scale));
        var drawHeight = Math.max(1, Math.round(imageHeight * scale));
        var drawX = Math.floor((size - drawWidth) / 2);
        var drawY = Math.floor((size - drawHeight) / 2);
        context.drawImage(image, drawX, drawY, drawWidth, drawHeight);
        var imageData = context.getImageData(0, 0, size, size);
        seed = pickSeedFromPixels(imageData.data, size, size);
      } catch (processingError) {
        finish(processingError);
        return;
      }
      finish(null, seed);
    };
    image.onerror = function () {
      finish(new Error("图片加载失败，无法读取像素"));
    };
    try {
      image.src = source;
    } catch (assignError) {
      finish(assignError);
    }
  }

  /* 回调：成功 cb(null, seed)，失败 cb(Error)。 */
  function seedFromDataURL(dataUrl, callback) {
    var done = typeof callback === "function" ? callback : noop;
    if (typeof dataUrl !== "string" || dataUrl.replace(/^\s+|\s+$/g, "").length < 4) {
      deferError(done, "无效的图片数据");
      return;
    }
    loadImageSource(dataUrl, done);
  }

  /* 回调：成功 cb(null, seed)，失败 cb(Error)。支持 File / Blob。 */
  function seedFromFile(file, callback) {
    var done = typeof callback === "function" ? callback : noop;
    if (!file || typeof file !== "object") {
      deferError(done, "缺少图片文件");
      return;
    }
    var Reader = typeof FileReader !== "undefined" ? FileReader : null;
    if (Reader) {
      var reader;
      try {
        reader = new Reader();
      } catch (createError) {
        deferError(done, "无法创建文件读取器");
        return;
      }
      var settled = false;
      reader.onload = function () {
        if (settled) return;
        settled = true;
        seedFromDataURL(String(reader.result || ""), done);
      };
      reader.onerror = function () {
        if (settled) return;
        settled = true;
        deferError(done, "读取图片文件失败");
      };
      try {
        reader.readAsDataURL(file);
      } catch (readError) {
        if (!settled) {
          settled = true;
          deferError(done, "读取图片文件失败");
        }
      }
      return;
    }
    if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      var objectUrl;
      try {
        objectUrl = URL.createObjectURL(file);
      } catch (urlError) {
        deferError(done, "无法读取图片文件");
        return;
      }
      loadImageSource(objectUrl, function (error, seed) {
        if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
          try { URL.revokeObjectURL(objectUrl); } catch (revokeError) {}
        }
        if (error) done(error);
        else done(null, seed);
      });
      return;
    }
    deferError(done, "当前环境不支持读取图片文件");
  }

  function promiseFromCallback(run) {
    if (typeof Promise === "undefined") {
      throw new Error("当前环境不支持 Promise，请使用回调接口");
    }
    return new Promise(function (resolve, reject) {
      run(function (error, seed) {
        if (error) reject(error);
        else resolve(seed);
      });
    });
  }

  function pickSeedFromDataURL(dataUrl) {
    return promiseFromCallback(function (callback) {
      seedFromDataURL(dataUrl, callback);
    });
  }

  function pickSeedFromFile(file) {
    return promiseFromCallback(function (callback) {
      seedFromFile(file, callback);
    });
  }

  /* ------------------------------------------------------------------
     7. CSS 应用辅助（可选）
     ------------------------------------------------------------------ */

  function resolvePalette(seedOrPalette) {
    if (seedOrPalette && seedOrPalette.vars && typeof seedOrPalette.vars === "object") {
      return seedOrPalette;
    }
    return buildPalette(seedOrPalette);
  }

  /*
     将 vars 写入目标元素的 style。target 默认 document.documentElement；
     无 DOM 时只返回 palette，不抛错。返回 buildPalette 的结果。
  */
  function applyPalette(seedOrPalette, target) {
    var palette = resolvePalette(seedOrPalette);
    var element = target || null;
    if (!element && typeof document !== "undefined" && document) {
      element = document.documentElement || document.body || null;
    }
    if (element && element.style && typeof element.style.setProperty === "function") {
      for (var key in palette.vars) {
        if (hasOwn.call(palette.vars, key)) {
          element.style.setProperty(key, palette.vars[key]);
        }
      }
    }
    return palette;
  }

  /*
     生成可直接插入 style 的 CSS 文本。
     source 可为 buildPalette 的结果，也可为 vars 对象；selector 默认 ":root"。
  */
  function toCssText(source, selector) {
    var vars = null;
    if (source && source.vars && typeof source.vars === "object") vars = source.vars;
    else if (source && typeof source === "object") vars = source;
    if (!vars) vars = buildPalette().vars;
    var lines = [];
    for (var key in vars) {
      if (hasOwn.call(vars, key)) {
        lines.push("  " + key + ": " + vars[key] + ";");
      }
    }
    return (selector || ":root") + " {\n" + lines.join("\n") + "\n}\n";
  }

  /* ------------------------------------------------------------------
     8. 导出
     ------------------------------------------------------------------ */

  return {
    version: VERSION,
    DEFAULT_SEED: DEFAULT_SEED,
    DEFAULT_PALETTE_NAME: DEFAULT_PALETTE_NAME,
    buildPalette: buildPalette,
    paletteName: paletteName,
    normalizeSeed: normalizeSeed,
    isValidSeed: isValidSeed,
    pickSeedFromPixels: pickSeedFromPixels,
    seedFromDataURL: seedFromDataURL,
    seedFromFile: seedFromFile,
    pickSeedFromDataURL: pickSeedFromDataURL,
    pickSeedFromFile: pickSeedFromFile,
    applyPalette: applyPalette,
    toCssText: toCssText,
    contrastRatio: contrastRatio,
    relativeLuminance: relativeLuminance,
    rgbToOklch: rgbToOklch,
    hexToRgb: hexToRgbBytes
  };
});
