import { app } from 'electron'
import { get, run, transaction } from './db'
import { dayKey, insertMessage, setMeta, setSetting } from './repo'
import { saveKey } from './vault'

// بيانات عرض للاختبارات ولقطات الشاشة فقط (JISR_SEED=demo). لا تعمل في النسخة المحزّمة.

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const SEED = {
  cw: id(1),
  gpt: id(2),
  cp: id(3),
  marketing: id(11),
  store: id(12),
  design: id(13),
  imported: id(14),
  welcome: id(101)
}

const titles: [string, string[]][] = [
  [SEED.marketing, ['صفحة الترحيب', 'خطة الإطلاق', 'أفكار منشورات']],
  [SEED.store, ['سلة المشتريات', 'صفحة الدفع', 'إشعارات الطلب', 'مراجعة قاعدة البيانات', 'اختبارات الواجهة']],
  [SEED.design, ['ألوان الهوية', 'شاشة الإعدادات']],
  [
    SEED.imported,
    [
      'خطة تمارين أسبوعية',
      'ترجمة عقد إيجار',
      'وصفات عشاء سريعة',
      'شرح الفائدة المركبة',
      'رسالة اعتذار رسمية',
      'مقارنة أجهزة لابتوب',
      'تلخيص كتاب',
      'أفكار هدايا',
      'جدول مذاكرة',
      'تصحيح كود بايثون',
      'رحلة إلى أبها',
      'سيرة ذاتية',
      'أسئلة مقابلة عمل',
      'ميزانية الشهر'
    ]
  ]
]

export async function seedDemo(): Promise<void> {
  if (app.isPackaged || process.env['JISR_SEED'] !== 'demo') return
  if (get('SELECT id FROM profiles LIMIT 1')) return

  const t0 = Date.now()
  transaction(() => {
    const profiles: [string, string, string, string][] = [
      [SEED.cw, 'العمل', 'anthropic', 'claude-opus-5-5'],
      [SEED.gpt, 'شخصي', 'openai', 'gpt-5.5'],
      [SEED.cp, 'شخصي', 'anthropic', 'claude-opus-5-5']
    ]
    const models = {
      anthropic: [
        { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', maxOutput: 128000, maxInput: 1000000 },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', maxOutput: 128000, maxInput: 1000000 }
      ],
      openai: [{ id: 'gpt-5.5', label: 'gpt-5.5', maxOutput: null, maxInput: null }]
    }
    profiles.forEach(([pid, name, provider, model], i) => {
      run(
        `INSERT INTO profiles(id, name, provider, kind, default_model, models_json, budget_day, budget_week, position, created_at)
         VALUES(:id, :name, :provider, 'api', :model, :models, 100000, 100000, :position, :createdAt)`,
        { id: pid, name, provider, model, models: JSON.stringify(models[provider as 'anthropic' | 'openai']), position: i, createdAt: t0 + i }
      )
    })
    const usage: [string, number, number][] = [
      [SEED.cw, 42000, 26000],
      [SEED.gpt, 18000, 17000],
      [SEED.cp, 6000, 16000]
    ]
    for (const [pid, today, yesterday] of usage) {
      run('INSERT INTO usage(profile_id, day, tokens) VALUES(:pid, :day, :tokens)', { pid, day: dayKey(t0), tokens: today })
      run('INSERT INTO usage(profile_id, day, tokens) VALUES(:pid, :day, :tokens)', { pid, day: dayKey(t0 - 86_400_000), tokens: yesterday })
    }

    let n = 100
    titles.forEach(([gid, list], gi) => {
      const name = gi === 0 ? 'التسويق' : gi === 1 ? 'تطبيق المتجر' : gi === 2 ? 'التصميم' : 'مستوردة من ChatGPT'
      run("INSERT INTO groups(id, name, prompt, position, created_at) VALUES(:id, :name, '', :position, :createdAt)", {
        id: gid,
        name,
        position: gi,
        createdAt: t0 + gi
      })
      list.forEach((title, i) => {
        n++
        const updated = t0 - (gi * 100 + i) * 60_000
        run(
          `INSERT INTO threads(id, group_id, title, origin, created_at, updated_at)
           VALUES(:id, :groupId, :title, :origin, :createdAt, :updatedAt)`,
          { id: id(n), groupId: gid, title, origin: gi === 3 ? 'chatgpt' : null, createdAt: updated - 3_600_000, updatedAt: updated }
        )
      })
    })
    if (get<{ id: string }>('SELECT id FROM threads WHERE id = :id', { id: SEED.welcome })) {
      const t = SEED.welcome
      insertMessage({ threadId: t, role: 'user', profileId: SEED.cw, content: '@Claude اكتب نص صفحة الترحيب، ثم @ChatGPT راجعه.' })
      insertMessage({
        threadId: t,
        role: 'assistant',
        profileId: SEED.cw,
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        content: '«كل حساباتك، محادثة واحدة. ابدأ في أي حساب وكمّل في غيره بدون ما تنسخ شيء.»'
      })
      insertMessage({
        threadId: t,
        role: 'assistant',
        profileId: SEED.gpt,
        provider: 'openai',
        model: 'gpt-5.5',
        auto: true,
        content: 'واضح. أقترح «بدون نسخ ولصق» بدل «بدون ما تنسخ شيء» لأنها أقصر.'
      })
      insertMessage({ threadId: t, role: 'user', profileId: SEED.gpt, content: 'طبّق الاقتراح وأعطني نسخة إنجليزية قصيرة.' })
      insertMessage({
        threadId: t,
        role: 'assistant',
        profileId: SEED.gpt,
        provider: 'openai',
        model: 'gpt-5.5',
        content: '«كل حساباتك، محادثة واحدة، بدون نسخ ولصق.» — ⁦“All your accounts, one conversation.”⁩'
      })
      const plan = id(102)
      insertMessage({ threadId: plan, role: 'user', profileId: SEED.cw, content: '@Claude اكتب خطة إطلاق مختصرة، و@ChatGPT راجعها.' })
      insertMessage({
        threadId: plan,
        role: 'assistant',
        profileId: SEED.cw,
        provider: 'anthropic',
        content: 'خطة إطلاق من ثلاث مراحل: نسخة تجريبية، ثم قائمة انتظار، ثم إطلاق عام.'
      })
      insertMessage({
        threadId: plan,
        role: 'assistant',
        profileId: SEED.gpt,
        provider: 'openai',
        auto: true,
        content: 'المرحلة الثانية غامضة: كيف تمنع قائمة الانتظار من أن تطول بلا نهاية؟'
      })
      const posts = id(103)
      insertMessage({ threadId: posts, role: 'user', profileId: SEED.gpt, content: 'أعطني ثلاث أفكار منشورات عن جسر.' })
      insertMessage({
        threadId: posts,
        role: 'assistant',
        profileId: SEED.gpt,
        provider: 'openai',
        content:
          '١. قبل وبعد: نفس السؤال في حسابين، والجواب في محادثة واحدة.\n٢. «كمّل من حيث وقفت» في خمس عشرة ثانية.\n٣. كاتب ومراجع يشتغلان على نفس الفقرة.'
      })
    }
    setSetting('activeProfileId', SEED.gpt)
    setSetting('duoA', SEED.cw)
    setSetting('duoB', SEED.gpt)
    // مجموعة «مستوردة من ChatGPT» التجريبية هي نفسها التي يضيف لها الاستيراد.
    setMeta('importGroup:chatgpt', SEED.imported)
    // مجلد التنزيلات في الاختبارات فارغ؛ الاستيراد التلقائي يبقى كما هو.
  })
  // مفاتيح وهمية للخادم الوهمي في الاختبارات.
  await saveKey(SEED.cw, 'sk-ant-test-work-0000000000000000')
  await saveKey(SEED.gpt, 'sk-test-personal-0000000000000000')
  await saveKey(SEED.cp, 'sk-ant-test-personal-000000000000')
}
