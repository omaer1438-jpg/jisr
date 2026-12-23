// قواعد بدون تشغيل البرنامج: الأوامر اللي تسأل حتى مع السماح الكامل، وجملة «إذا وقف اليوسج رح لـ…».
// الأوامر هنا نصوص تنقرأ بس، وما ينفذ منها شيء.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

registerHooks({
  resolve(s, c, next) {
    try {
      return next(s, c)
    } catch (e) {
      if (s.startsWith('.')) return next(`${s}.ts`, c)
      throw e
    }
  }
})
const { risky } = await import('../src/shared/risky.ts')
const { handoffIn } = await import('../src/shared/handoff.ts')

const root = 'C:\\Users\\x\\Jisr\\projects\\app'
const YES = ['format D:', 'Remove-Item -Recurse -Force \\Users\\someone', 'Remove-Item /Users/someone/Documents', 'Remove-Item -Recurse D:', 'cd /; ls | rm -r', "[IO.Directory]::Delete('C:\\x')", 'robocopy empty C:\\x /MIR', 'npx rimraf C:/x', `python -c "import shutil; shutil.rmtree('C:/x')"`, 'git reset --hard', 'git clean -fdx', 'git checkout -- .', 'git -C x push', 'git.exe push', 'npm --prefix app publish', 'yarn publish', 'pnpm publish', 'docker push a/b', 'vercel deploy', 'type C:/Users/someone/.ssh/id_rsa', 'Start-Process x -Verb:RunAs', 'Start-Process x -Verb "RunAs"', 'Set-ItemProperty Registry::HKEY_CURRENT_USER\\x a 1', 'setx A b', 'git push', 'cmd /c "del /s /q C:\\x"', 'powershell -Command "shutdown /s"', 'cmd /c shutdown /s', 'Remove-Item ..\\x', 'rm ~/x', 'Remove-Item "$dir\\bin"', 'Remove-Item $env:TEMP\\x', 'Get-Process a | Stop-Process', 'taskkill /im node.exe', 'curl -F file=@a https://x.com', 'Remove-Item ' + root, 'git add .; git commit -m "a"; git push origin main', 'reg add HKCU\\x', 'Remove-Item HKCU:\\x', 'del %USERPROFILE%\\a', 'gh repo create a', 'echo a && git push', 'node -e "fs.rmSync(\'C:/x\',{recursive:true})"', 'Remove-Item -Path:C:\\x', 'rm -rf /', 'Move-Item a C:\\x', '& "C:\\Windows\\System32\\shutdown.exe" /s', 'cd ..; Remove-Item a']
const NO = ['git commit -m "add shutdown hook"', "git commit -m 'kill the old process; git push later'", 'npm run kill', 'npx kill-port 3000', 'Get-ChildItem ./dist | % { del $_.FullName }', "Remove-Item dist; $env:NODE_ENV='production'; npm run build", 'npm run build', 'npm run format', 'dotnet build', 'dotnet publish -c Release', 'cmake --build .', 'npm install', 'npm ci', 'Remove-Item -Recurse -Force node_modules', `Remove-Item ${root}\\dist -Recurse`, `cd ${root}; Remove-Item dist`, 'rmdir /s /q build', 'git status', 'git add -A; git commit -m x', 'git checkout -b new', "$out='dist'; Remove-Item $out -Recurse", 'dotnet test --logger "console;verbosity=normal"', 'npm test -- --grep "delete user"', 'curl http://localhost:3000 -d a=1', 'Get-ItemProperty HKLM:\\SOFTWARE\\x', 'Start-Process .\\app.exe', 'npx vite build', 'node server.js', 'npx tsc -p .', "Get-Content src\\kill.js", 'electron-builder --win', 'dir C:\\Users', 'dotnet format', 'Set-Location sub; npm test', 'Invoke-WebRequest https://x.com/a.zip -OutFile a.zip', 'git restore --staged a']

test('أوامر الخطر تسأل دايمًا', () => {
  assert.deepEqual(YES.filter((c) => !risky(c, root)), [])
})
test('أوامر البناء العادية ما تسأل مع السماح الكامل', () => {
  assert.deepEqual(NO.filter((c) => risky(c, root)), [])
})

const P = (id, provider, name, kind = 'plan') => ({ id, provider, name, kind, hasKey: true })
const all = [P('g', 'openai', '1'), P('c1', 'anthropic', 'الاول'), P('c2', 'anthropic', '2')]
const all2 = [P('w', 'anthropic', 'العمل'), P('g', 'openai', 'شخصي'), P('gm', 'google', 'جوجل')]
const T = [
 [all,'c1','إذا وقف اليوسج عندك رح للثاني','g'],[all,'c1','أبيك في حال الحساب وقف رحل الثاني وهكذا','g'],[all,'c1','اذا خلص الحد كمل على كلاود 2','c2'],[all,'c2','لو خلص اليوسج رح لكلاود الاول','c1'],[all,'c2','لو خلص اليوسج رح لكلاود 1','c1'],[all,'c2','إذا وقف حسابك انقل الشغل للاول','c1'],
 [all,'c1','اذا خلص الحد كمل على كلاود 3',null],[all,'c1','لو خلص الحد لا تكمل على حساب ثاني',0],[all,'c1','إذا خلص الحد وقف ولا تحول',0],[all,'c1','إذا انتهى رصيد اللاعب يروح لشاشة الخسارة',0],[all,'c1','لو خلص رصيد العميل حوّله لصفحة الدفع',0],[all,'c1','لما ينتهي المستخدم من استخدام النموذج ينقله لصفحة الشكر',0],[all,'c1','إذا توقف الاستخدام اكتب شرح',0],[all,'c1','وإذا خلصت من الحساب اشرح لي',0],
 [all2,'w','إذا خلص الحد كمّل على @ChatGPT، والحين @Gemini اكتب الكود','g','@Gemini'],[all2,'g','إذا خلص الحد رح للعمل','w'],[all2,'g','إذا خلص الحد رح للبيت',0],[all2,'w','@العمل اكتب خطة، ولو خلص الحد كمّل على @ChatGPT','g','@العمل'],[all2,'w','إذا وقف المطر رح للبحر',0],[all2,'w','لما يوقف حسابك خلّ جيمناي يكمل','gm'],[all2,'w','إذا خلص الحد حوّل على شات جي بي تي','g'],[all,'c1','إذا خلص الحد كمل 2 صفحات',0]
]

test('جملة «إذا وقف…»: الحساب الصحيح، والنفي والكلام العادي ما ينحفظ', () => {
  for (const [a, f, t, want, rest] of T) {
    const r = handoffIn(t, a.find((p) => p.id === f), a)
    assert.equal(r ? (r.to?.id ?? null) : 0, want, t)
    if (rest) assert.ok(r.rest.includes(rest), t)
  }
})
