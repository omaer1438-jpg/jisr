# جسر — الفكرة والبنية التقنية

Dec 18, 2026 · @iwgk

## الفكرة في سطرين

تطبيق سطح مكتب واحد تضع فيه كل حساباتك (Claude وChatGPT، عمل وشخصي)، تتنقل بينها باختصار لوحة مفاتيح، تكمل أي محادثة بأي حساب تلقائيًا بدون نقل، وتشغّل وكيلين معًا: جنبًا لجنب للمقارنة، أو بالتتابع (واحد يكتب والثاني يراجع).

## نوعان من الحسابات

| النوع | كيف يتصل | ماذا يقدر |
| --- | --- | --- |
| حساب API | مفتاح Anthropic أو OpenAI الرسمي | كل الميزات: محادثة موحّدة، متابعة تلقائية، وكيلان، عدّاد استهلاك |
| حساب ويب (اشتراك) | نافذة claude.ai أو chatgpt.com داخل التطبيق، بجلسة معزولة لكل حساب | تبديل سريع بين الحسابات فقط، بلا متابعة تلقائية |

حسابات الويب تعمل مثل ملفات تعريف منفصلة في المتصفح: كل حساب له كوكيز خاصة (`partition: persist:<id>`)، وأنت من يكتب ويرسل. التطبيق لا يتحكم بها آليًا ولا يقرأ محتواها، لأن أتمتة واجهات الويب الاستهلاكية مخالفة لشروط الخدمتين. وكذلك لا تُستخدم الحسابات المتعددة للالتفاف على حدود الاستخدام؛ الغرض فصل العمل عن الشخصي والانتقال بينها.

## التقنيات

- **Electron + React + TypeScript** (نفس بيئة برامجك الحالية، وتشتغل على VS Code).
- **SQLite** عبر `better-sqlite3` لتخزين كل شيء محليًا.
- **مفاتيح API** تُحفظ مشفّرة بـ `safeStorage` من Electron (سلسلة مفاتيح النظام)، ولا تصل أبدًا لواجهة الرسم.
- **SDK الرسمية:** `@anthropic-ai/sdk` و `openai` مع البث (streaming).
- **Zustand** للحالة في الواجهة.

## هيكل المجلدات

```
jisr/
  src/
    main/                 # عملية Electron الرئيسية (Node)
      index.ts            # النوافذ + تسجيل IPC
      db.ts               # SQLite + الترحيلات
      vault.ts            # حفظ/قراءة المفاتيح عبر safeStorage
      providers/
        types.ts          # واجهة Provider الموحّدة
        anthropic.ts
        openai.ts
      orchestrator.ts     # وكيلان: جنبًا لجنب + التتابع
      context.ts          # بناء السياق لأي حساب + التلخيص التلقائي
      importers/
        claude-export.ts  # يقرأ conversations.json من تصدير Claude
        chatgpt-export.ts # يقرأ conversations.json من تصدير ChatGPT
      webSessions.ts      # نوافذ الويب المعزولة
    preload/
      index.ts            # contextBridge: يكشف window.jisr فقط
    renderer/             # React
      App.tsx
      components/  Sidebar, Pane, Composer, HandoffDialog, CommandPalette
      store.ts
  package.json
```

## قاعدة البيانات

```sql
CREATE TABLE profiles(
  id TEXT PRIMARY KEY, name TEXT, provider TEXT,      -- 'anthropic' | 'openai'
  kind TEXT,                                          -- 'api' | 'web'
  default_model TEXT, color TEXT, hotkey INTEGER, created_at INTEGER);
CREATE TABLE workspaces(id TEXT PRIMARY KEY, name TEXT);
CREATE TABLE threads(                                 -- المحادثة غير مربوطة بحساب
  id TEXT PRIMARY KEY, workspace_id TEXT, title TEXT, created_at INTEGER);
CREATE TABLE messages(
  id TEXT PRIMARY KEY, thread_id TEXT,
  profile_id TEXT,                                    -- الحساب الذي كتب الرد (فارغ لرسائلك)
  role TEXT,                                          -- user | assistant
  content TEXT, source TEXT,                          -- 'live' | 'import' | 'relay'
  tokens_in INTEGER, tokens_out INTEGER, created_at INTEGER);
CREATE TABLE summaries(                               -- ملخص الجزء القديم من المحادثات الطويلة
  thread_id TEXT, up_to_message_id TEXT, content TEXT, created_at INTEGER);
```

المفاتيح نفسها ليست في الجدول؛ `vault.ts` يحفظها في ملف مشفّر باسم `profile.id`.

## واجهة المزوّد الموحّدة

```ts
export interface Provider {
  stream(opts: {
    apiKey: string; model: string;
    system?: string;
    messages: { role: 'user' | 'assistant'; content: string }[];
    signal: AbortSignal;
    onToken: (t: string) => void;
  }): Promise<{ text: string; tokensIn: number; tokensOut: number }>;
}
```

كل مزوّد يحوّل من/إلى هذه الصيغة. هذا ما يجعل النقل بين Claude وChatGPT ممكنًا: الرسائل مخزّنة بصيغة محايدة.

## قنوات IPC

| القناة | الوظيفة |
| --- | --- |
| `profiles:list / add / remove` | إدارة الحسابات (الإضافة تستقبل المفتاح وتمرره للخزنة مباشرة) |
| `chat:send` | يرسل رسالة في محادثة إلى أي حساب، مع السياق كاملًا، ويبث الرد عبر `chat:token` |
| `duo:start` | بدء الوكيلين: جنبًا لجنب أو كاتب ثم مراجع |
| `duo:stop` | إيقاف الوكيلين فورًا |
| `import:file` | استيراد ملف تصدير رسمي |
| `import:watch` | مراقبة مجلد التنزيلات واستيراد أي تصدير جديد تلقائيًا |
| `web:open` | فتح جلسة ويب معزولة لحساب |

الإعدادات الأمنية: `contextIsolation: true`، `nodeIntegration: false`، `sandbox: true`.

## الوكيلان (Orchestrator)

**جنبًا لجنب:** نفس الرسالة تُرسل للوحتين بالتوازي (`Promise.all`)، كل لوحة تبث ردها مستقلة.

**التتابع (كاتب ← مراجع):**

```ts
for (let round = 1; round <= maxRounds; round++) {
  const draft  = await send(A, lastInput);
  if (signal.aborted) break;
  const review = await send(B, `[من الكاتب]\n${draft}\nراجع وأعطني ملاحظات محددة. إذا لا يوجد شيء اكتب: موافق`);
  if (/^موافق/.test(review.trim())) break;
  lastInput = `ملاحظات المراجع:\n${review}\nطبّقها.`;
}
```

حد الجولات (افتراضي ٣) وزر «إيقاف» إجباريان، حتى لا تستهلك الرموز بلا نهاية. كل رسالة بين الوكيلين تُحفظ بـ `source = 'relay'` لتظهر بلون مختلف.

## المتابعة التلقائية بدون نقل

المحادثة ملك جسر، لا ملك حساب معيّن. كل رد يُحفظ ومعه اسم الحساب الذي كتبه، وأي حساب تختاره للرد التالي يستلم المحادثة كاملة.

1. **تبديل الحساب:** تختار حسابًا آخر من مربع الكتابة أو بـ `Ctrl+1…9` وترسل. `context.ts` يحوّل تاريخ المحادثة لصيغة المزوّد الجديد ويرسله. لا نسخ ولا نافذة نقل.
2. **محادثة طويلة:** إذا تجاوز التاريخ حد سياق النموذج، يُلخّص الجزء القديم مرة واحدة ويُحفظ في `summaries`، وتبقى آخر ٢٠ رسالة كاملة.
3. **الوكيلان يتحاوران:** بذكر `@Claude` و `@ChatGPT` في رسالة واحدة، أو بوضع «كاتب ثم مراجع»، يرد كل حساب على الآخر تلقائيًا داخل نفس المحادثة.
4. **محادثات صفحات الويب:** لا تُتابَع تلقائيًا، لأن جسر لا يقرأ claude.ai ولا chatgpt.com. تصدير بياناتك الرسمي يُستورد تلقائيًا (القسم التالي) وتكمله هنا.

```ts
function buildContext(threadId: string, target: Profile) {
  const msgs = db.messages(threadId);              // كل الردود من كل الحسابات
  const fit  = fitToWindow(msgs, target.model);    // يلخّص القديم عند الحاجة
  return fit.map(m => ({ role: m.role, content: m.content }));
}
```

## استيراد التاريخ القديم

Claude وChatGPT كلاهما يتيح تصدير بياناتك رسميًا من الإعدادات (ملف ZIP فيه `conversations.json`). المستورد يقرأ الملف ويحوله لجداول `threads` و `messages` بـ `source = 'import'`، ويراقب مجلد التنزيلات فيستورد أي تصدير جديد تلقائيًا، فتكمل أي محادثة قديمة بأي حساب.

## التنقل السريع

- `Ctrl+1…9`: تفعيل الحساب في اللوحة الحالية.
- `Ctrl+K`: لوحة أوامر (بحث في المحادثات، تبديل حساب، نقل، وضع).
- `Ctrl+Shift+H`: تشغيل الوكيلين أو إيقافهما.
- `Ctrl+Enter`: إرسال.

## مراحل البناء

| المرحلة | المحتوى |
| --- | --- |
| ١ — النواة | الحسابات (API فقط) + الخزنة + محادثة واحدة بالبث + SQLite |
| ٢ — الوكيلان | لوحتان، جنبًا لجنب، التتابع مع حد الجولات والإيقاف |
| ٣ — المتابعة التلقائية | المحادثة الموحّدة + التلخيص التلقائي + الوكيلان بالذكر @ |
| ٤ — الويب والاستيراد | جلسات ويب معزولة + مستوردا التصدير + مراقبة مجلد التنزيلات |
| ٥ — التلميع | لوحة الأوامر، عدّاد الاستهلاك، البحث، التحزيم بـ electron-builder |

## تنبيهات

- مفاتيح API تُحاسب حسب الاستخدام، منفصلة عن اشتراك Claude Pro أو ChatGPT Plus.
- التتابع يضاعف الاستهلاك؛ اعرض التكلفة التقديرية قبل البدء.
- لا تُخزّن المفاتيح أو الكوكيز في ملفات المشروع ولا ترفعها على GitHub.

## كيف ترتبط الجلسات والنماذج

النماذج لا تتصل ببعض مباشرة. جسر هو الوسيط: يحفظ كل رسالة في جدول واحد، ولما يرد حساب يأخذ جسر رده ويضعه في سياق الحساب التالي. لذلك تشوف Claude وChatGPT كأنهم في نفس الغرفة، وهم في الحقيقة يقرأون نفس المحادثة المحفوظة عندك.

## محلي بالكامل

- لا يوجد خادم خاص بجسر. المحادثات في SQLite على جهازك، والمفاتيح في سلسلة مفاتيح النظام.
- العملية الرئيسية فيها قائمة سماح: الاتصال الخارجي مسموح فقط إلى `api.anthropic.com` و`api.openai.com`، و`generativelanguage.googleapis.com` إذا فعّلت الفيديو. أي اتصال آخر يُرفض.
- الحد الوحيد: نص الرسالة يُرسل للمزوّد لما يرد. إذا تبي شيئًا لا يخرج أبدًا، فعّل النموذج المحلي (Ollama) لتلك المجموعة.

## التحويل والتكملة

الحساب يُعتبر متوقفًا في ثلاث حالات: وصل حد الطلبات (خطأ 429)، أو وصل سقف الميزانية اللي حددته له، أو المزوّد معطّل. عندها جسر يتبع قاعدتك:

```ts
async function send(thread: Thread, profile: Profile) {
  try {
    return await providers[profile.provider].stream(buildContext(thread.id, profile));
  } catch (e) {
    if (!isStopped(e)) throw e;
    const next = routes.fallbackFor(profile.id);          // من جدول routes
    if (next && settings.autoFallback) return send(thread, next);
    return jobs.resumeWhenAvailable(thread.id, profile.id, e.retryAfter); // تكمل وحدها
  }
}
```

نافذة الخمس ساعات خاصة باشتراكات claude.ai. مفاتيح API لها بدلها حدود طلبات وسقف إنفاق، وجسر يتعامل معها بنفس الطريقة: يحوّل للبديل أو ينتظر ويكمل. التحويل مصمم بين مزوّدين مختلفين؛ لا يوجد تحويل متسلسل بين حسابين من نفس المزوّد للالتفاف على حدوده، لأن هذا يخالف شروطه.

## التعليمات الخفية والجدولة

- **التعليمات:** عامة، ثم تعليمات المجموعة، ثم الأمر السريع (`/مراجعة_كود`). تُدمج بهذا الترتيب في رسالة `system` ولا تظهر في المحادثة.
- **الجدولة:** `node-cron` في العملية الرئيسية. المهمة تشتغل والبرنامج مفتوح، مع خيار التشغيل مع بدء النظام. مهام «التكملة» تُنشأ تلقائيًا لما يتوقف حساب بلا بديل.

## الكود والصور والفيديو والتصميم

| النوع | من يقوم به | كيف |
| --- | --- | --- |
| كود | Claude وChatGPT | إضافة الملفات وGit: قراءة وكتابة داخل المجلدات المسموحة، أوامر الطرفية بعد موافقتك، وعرض الفروقات |
| فهم الصور | Claude وChatGPT | ترفق الصورة في الرسالة |
| توليد الصور | OpenAI | واجهة توليد الصور في OpenAI |
| توليد الفيديو | Google Gemini (اختياري) | OpenAI أوقفت واجهة Sora، فالفيديو عبر Gemini API بمفتاح Google |
| التصميم | Claude وChatGPT | يكتبان HTML أو SVG، وجسر يعرضه في معاينة معزولة داخل المحادثة |

## المجموعات

كل محادثة تنتمي لمجموعة. المجموعة تحمل تعليماتها الخفية، وحسابها الافتراضي، ومجلد الكود المسموح لها، وتظهر في نفس القائمة الجانبية.

## الإضافات (MCP)

جسر عميل MCP. عند التشغيل يقرأ `~/Jisr/plugins/*.json`، ويشغّل كل خادم محلي كعملية فرعية (stdio)، ويحوّل أدواته لصيغة الأدوات عند Anthropic وOpenAI، فيستخدمها أي نموذج. الإضافات المضمّنة: الملفات، Git، الصور، التصميم. إضافاتك تضعها في المجلد مرة وتصير جزءًا من البرنامج، وتقدر تضمّنها في ملف التثبيت. أي أداة تكتب أو تحذف أو تتصل بالشبكة تطلب موافقتك أول مرة.

```sql
CREATE TABLE groups(id TEXT PRIMARY KEY, name TEXT, prompt TEXT,
  default_profile_id TEXT, folder_path TEXT);
ALTER TABLE threads ADD COLUMN group_id TEXT;
CREATE TABLE prompts(scope TEXT, scope_id TEXT, content TEXT);       -- global | group | command
CREATE TABLE routes(from_profile TEXT, to_profile TEXT, then_action TEXT); -- wait | stop
CREATE TABLE jobs(id TEXT PRIMARY KEY, name TEXT, group_id TEXT, profile_id TEXT,
  cron TEXT, prompt TEXT, status TEXT);                              -- active | waiting | paused
CREATE TABLE plugins(id TEXT PRIMARY KEY, path TEXT, enabled INTEGER);
```

## الربط مع Claude Code في VS Code

جسر يشغّل خادم MCP صغيرًا على جهازك فقط (`127.0.0.1`)، محميًا برمز سري. Claude Code في VS Code يتصل به، فيصير جسر أداة من أدواته.

| الأداة | ماذا تسوي |
| --- | --- |
| `jisr_list_threads` | تعرض محادثات مجموعة معيّنة |
| `jisr_read_thread` | تقرأ محادثة كاملة، فيبدأ Claude Code من حيث وقفت |
| `jisr_ask` | ترسل سؤالًا لحساب في جسر، مثل: اطلب من ChatGPT يراجع هذا الكود |
| `jisr_post` | تحفظ نتيجة شغل Claude Code في محادثة داخل جسر |

الإضافة من الطرفية:

```bash
claude mcp add --transport http jisr http://127.0.0.1:7777/mcp \
  --header "Authorization: Bearer <الرمز من إعدادات جسر>"
```

في إضافة VS Code نفسها تُضاف من «Manage MCP Servers»، لأن قائمتها قد تكون منفصلة عن قائمة الطرفية. الخادم لا يقبل أي اتصال من خارج جهازك، وأي أداة تكتب في جسر تطلب موافقتك أول مرة.

## المصادر

- [Sora 2 API — نهاية الخدمة](https://zilliz.com/ai-faq/can-developers-still-use-the-sora-api)
- [توليد الفيديو في Gemini API](https://ai.google.dev/gemini-api/docs/video?hl=ja)
- [MCP connector في Claude API](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector)
