# جسر — ملفات التصميم

ضع هذا المجلد داخل مشروعك، ثم اطلب من Claude Code في VS Code:

> اقرأ مجلد jisr-design-kit وابنِ واجهة جسر في Electron + React حسب الشاشات والألوان فيه.

## المحتويات

| المجلد | ما فيه |
|---|---|
| `logo/` | الشعار المعتمد: أيقونة التطبيق (داكنة وفاتحة) والكلمة مع القوس. الحروف محوّلة لمسارات، فلا تحتاج خطًا. |
| `icons/` | أيقونة التطبيق بكل الأحجام: `icon.png` لـ Electron، و`icon.ico` لويندوز، و`icon.icns` للماك. |
| `tokens/` | الألوان والخطوط والمسافات والزوايا والحركة: `tokens.css` للواجهة و`tokens.json` للكود. |
| `screens/` | الشاشات المرجعية: `Final` (الشاشة الرئيسية)، `Settings` (الإعدادات)، `Brand`، `Palette`، `Icons`، `How`. |
| `docs/architecture.md` | البنية التقنية كاملة: قاعدة البيانات، IPC، التحويل، الإضافات، الربط مع Claude Code. |
| `fonts/` | خط الشعار Reem Kufi مع رخصته (OFL). خط الواجهة IBM Plex Sans Arabic متاح مجانًا من Google Fonts. |

## ملاحظة لـ Claude Code

Files in `screens/` are design references in a canvas format, not runnable pages: each one's markup sits inside `<x-dc>`, `{{name}}` holes are filled by the `renderVals()` method in the `<script type="text/x-dc">` block, and `<sc-if>` / `<sc-for>` are conditionals and loops. Read them for layout, spacing, copy, states and animations, then rebuild them as React components using `tokens/tokens.css`. The UI is right-to-left Arabic (`dir="rtl"`). Honor `prefers-reduced-motion`.
