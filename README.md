# PING TABLET Camp bot — Cloudflare Workers + KV

Бот работает на Cloudflare Workers: Telegram webhook + Cloudflare KV. Отдельная SQL-база не нужна.
Python-файлы исходной версии оставлены как резервная копия; Worker их не запускает.

## Возможности
- /start — панель администратора.
- Начисление +100 за победу.
- Ручное начисление и списание баллов.
- Переименование команд.
- Общий рейтинг и история последних 50 начислений.
- Закреплённый рейтинг через /setup_scoreboard.
- Команды, очки, история, настройки рейтинга и незавершённые действия хранятся в KV.

Права доступа оставлены как в исходном коде: действия доступны только ADMIN_IDS.

## 1. Создать KV namespace
Cloudflare Dashboard → Workers & Pages → KV → Create namespace.
Название: ptpointszima-store.
Скопируй Namespace ID и замени REPLACE_WITH_KV_NAMESPACE_ID в wrangler.toml.

## 2. Установить Wrangler
npm install
npx wrangler login

## 3. Добавить секреты
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET

WEBHOOK_SECRET — случайная строка из латинских букв и цифр длиной 32–64 символа.
Не добавляй токены и секреты в GitHub.

## 4. Развернуть
npx wrangler deploy

После deploy получишь URL вида https://ptpointszima.<account>.workers.dev

## 5. Подключить Telegram webhook
Выполни, подставив URL Worker, токен и тот же WEBHOOK_SECRET:

curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://ptpointszima.<account>.workers.dev/telegram/webhook","secret_token":"<WEBHOOK_SECRET>","allowed_updates":["message","callback_query"]}'

Проверка:
curl "https://api.telegram.org/bot<BOT_TOKEN>/getWebhookInfo"
Открой https://ptpointszima.<account>.workers.dev/health — должен вернуться JSON с ok:true.

## 6. Автоматический deploy из GitHub
Cloudflare Dashboard → Workers & Pages → Create → Connect to Git → выбери disvolo1/ptpointszima.
Build/deploy command: npx wrangler deploy. Root directory: /.
Добавь BOT_TOKEN и WEBHOOK_SECRET в настройках Worker как secrets.

## Важно
- KV подходит для этого сценария, поскольку баллы начисляет один администратор. KV обновляется не мгновенно во всех регионах, поэтому не стоит делать параллельные массовые изменения.
- Не запускай polling-версию одновременно с webhook на том же токене.
- Сначала создай KV, задеплой Worker и проверь webhook; только после этого останови старый процесс.
- Старые Python-файлы оставлены в репозитории для отката.
