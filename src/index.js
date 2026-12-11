const ADMIN_IDS = new Set([128835770, 994383, 1121374935, 784976224, 786000737, 860227446]);
const DEFAULT_TEAMS = ["Да, это жестко", "эщкерешки", "3 дистрикт", "Райан Пингослинг", "Пив Таблет", "отдел подачи", "7Я", "Еще один пивной отряд", "99 ПРОБЛЕМ", "арбуз 10кг"];
const STATE_KEY = "ptpointszima:state";

function emptyState() {
  return {
    teams: DEFAULT_TEAMS.map((name, i) => ({ id: i + 1, name, score: 0 })),
    history: [],
    users: {},
    pending: {},
    scoreboard: null,
    nextHistoryId: 1
  };
}
async function getState(env) {
  let state = await env.STORE.get(STATE_KEY, "json");
  if (!state) {
    state = emptyState();
    await env.STORE.put(STATE_KEY, JSON.stringify(state));
  }
  return state;
}
async function putState(env, state) {
  await env.STORE.put(STATE_KEY, JSON.stringify(state));
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true, service: "ptpointszima-worker", storage: "cloudflare-kv" });
    }
    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") return new Response("Not found", { status: 404 });
    if (!env.WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) return new Response("Unauthorized", { status: 401 });
    try {
      const update = await request.json();
      await getState(env);
      await handleUpdate(update, env);
      return new Response("ok");
    } catch (error) {
      console.error("Webhook processing failed:", error);
      return new Response("ok");
    }
  },
};
async function tg(env, method, payload) {
  const response = await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/" + method, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!data.ok) {
    const error = new Error(data.description || ("Telegram API error: " + method));
    error.description = data.description || "";
    throw error;
  }
  return data.result;
}
const send = (env, chat_id, text, reply_markup) => tg(env, "sendMessage", { chat_id, text, parse_mode: "HTML", ...(reply_markup ? { reply_markup } : {}) });
const edit = (env, chat_id, message_id, text, reply_markup) => tg(env, "editMessageText", { chat_id, message_id, text, parse_mode: "HTML", ...(reply_markup ? { reply_markup } : {}) });
const answer = (env, callback_query_id, text, show_alert) => tg(env, "answerCallbackQuery", { callback_query_id, ...(text ? { text } : {}), ...(show_alert ? { show_alert: true } : {}) });
const pin = (env, chat_id, message_id) => tg(env, "pinChatMessage", { chat_id, message_id, disable_notification: true });
const isAdmin = (id, env) => ADMIN_IDS.has(Number(id)) || (env.ADMIN_ID && Number(id) === Number(env.ADMIN_ID));
const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const kb = rows => ({ inline_keyboard: rows });
const adminKb = () => kb([
  [{ text: "➕ Добавить баллы", callback_data: "add_points" }],
  [{ text: "🏆 Общий рейтинг", callback_data: "scoreboard" }],
  [{ text: "📜 История изменения баллов", callback_data: "history" }],
  [{ text: "✏️ Команды", callback_data: "teams" }],
]);
const backKb = () => kb([[{ text: "⬅️ Назад", callback_data: "home" }]]);
const teamKb = (list, prefix) => kb(list.map(t => [{ text: prefix === "rename" ? "✏️ " + t.name : t.name, callback_data: prefix + ":" + t.id }]).concat([[{ text: "⬅️ Назад", callback_data: "home" }]]));
const pointsKb = id => kb([
  [{ text: "🏆 Победа +100", callback_data: "win:" + id }],
  [{ text: "✏️ Ввести баллы", callback_data: "custom_points:" + id }],
  [{ text: "⬅️ Выбрать другую команду", callback_data: "add_points" }],
]);
async function teams(env) {
  return (await getState(env)).teams;
}
async function team(env, id) {
  return (await getState(env)).teams.find(t => t.id === Number(id)) || null;
}
async function saveUser(env, user) {
  const s = await getState(env);
  s.users[String(user.id)] = { username: user.username || null, first_name: user.first_name || null };
  await putState(env, s);
}
async function pending(env, userId) {
  return (await getState(env)).pending[String(userId)] || null;
}
async function setPending(env, userId, action, teamId) {
  const s = await getState(env);
  s.pending[String(userId)] = { action, team_id: teamId };
  await putState(env, s);
}
async function clearPending(env, userId) {
  const s = await getState(env);
  delete s.pending[String(userId)];
  await putState(env, s);
}
async function addPoints(env, t, points, user, activity) {
  const s = await getState(env);
  const target = s.teams.find(x => x.id === Number(t.id));
  if (!target) throw new Error("Team not found");
  target.score += points;
  s.history.unshift({
    id: s.nextHistoryId++, team_id: target.id, team_name: target.name, points,
    new_score: target.score, user_id: user.id, username: user.username || null,
    first_name: user.first_name || null, activity: activity || null, created_at: new Date().toISOString()
  });
  s.history = s.history.slice(0, 500);
  await putState(env, s);
  return target.score;
}
async function scoreboardConfig(env) {
  return (await getState(env)).scoreboard;
}
async function deleteScoreboardConfig(env) {
  const s = await getState(env); s.scoreboard = null; await putState(env, s);
}
async function saveScoreboardConfig(env, chatId, messageId) {
  const s = await getState(env); s.scoreboard = { chat_id: chatId, message_id: messageId }; await putState(env, s);
}
async function scoreboardText(env) {
  const list = [...await teams(env)].sort((a,b) => Number(b.score)-Number(a.score));
  const lines = ["🏆 ПИНГ ТАБЛЕТ КЭМП", "", " #    КОМАНДА             ОЧКИ", "──────────────────────────────"];
  const medals = ["🥇","🥈","🥉"];
  list.forEach((t,i) => {
    const rank = i < 3 ? medals[i] : String(i+1);
    lines.push(rank.padEnd(4) + " " + String(t.name).slice(0,18).padEnd(18) + " " + String(t.score).padStart(6));
  });
  lines.push("──────────────────────────────");
  return "<pre>" + esc(lines.join("\n")) + "</pre>";
}
async function updatePinned(env) {
  const config = await scoreboardConfig(env);
  if (!config) return;
  try {
    await edit(env, config.chat_id, config.message_id, await scoreboardText(env));
  } catch (e) {
    const d = String(e.description || e.message || "").toLowerCase();
    if (d.includes("message is not modified")) return;
    if (d.includes("message to edit not found") || d.includes("message can't be edited") || d.includes("message identifier is not specified")) {
      await deleteScoreboardConfig(env);
      console.warn("Pinned scoreboard unavailable; run /setup_scoreboard again.");
      return;
    }
    throw e;
  }
}
async function safeEdit(env, cb, text, keyboard) {
  try { await edit(env, cb.message.chat.id, cb.message.message_id, text, keyboard); }
  catch (e) { if (!String(e.description || e.message).toLowerCase().includes("message is not modified")) throw e; }
}
async function handleMessage(m, env) {
  if (!m.from || !isAdmin(m.from.id, env)) return;
  const text = (m.text || "").trim();
  if (!text) return;
  if (text === "/setup_scoreboard" || text.startsWith("/setup_scoreboard@")) {
    if (!["group","supergroup"].includes(m.chat.type)) {
      await send(env, m.chat.id, "❌ Эту команду нужно выполнить в целевом групповом чате."); return;
    }
    const old = await scoreboardConfig(env);
    if (old) {
      try {
        await edit(env, old.chat_id, old.message_id, await scoreboardText(env));
        await pin(env, old.chat_id, old.message_id);
        if (String(old.chat_id) === String(m.chat.id)) {
          await send(env, m.chat.id, "✅ Закреплённый рейтинг уже настроен и обновлён."); return;
        }
      } catch (_) { await deleteScoreboardConfig(env); }
    }
    try {
      const sent = await send(env, m.chat.id, await scoreboardText(env));
      await pin(env, m.chat.id, sent.message_id);
      await saveScoreboardConfig(env, m.chat.id, sent.message_id);
      await send(env, m.chat.id, "✅ <b>Публичный рейтинг настроен.</b>\n\nЭто сообщение теперь будет автоматически обновляться после изменения баллов.");
    } catch (e) {
      console.error("Scoreboard setup failed:", e);
      await send(env, m.chat.id, "❌ Не удалось закрепить рейтинг. Проверь, что бот — администратор чата и может закреплять сообщения.");
    }
    return;
  }
  if (text === "/start" || text.startsWith("/start@")) {
    await saveUser(env, m.from); await clearPending(env, m.from.id);
    await send(env, m.chat.id, "👑 <b>Панель администратора пинг таблет кэмп</b>\n\nВыбери действие:", adminKb()); return;
  }
  const action = await pending(env, m.from.id);
  if (!action) return;
  if (action.action === "rename") {
    if (text.length > 50) { await send(env, m.chat.id, "❗ Название слишком длинное.\nМаксимум 50 символов."); return; }
    const s = await getState(env), target = s.teams.find(t => t.id === action.team_id);
    if (!target) { await clearPending(env, m.from.id); await send(env, m.chat.id, "Команда не найдена."); return; }
    target.name = text; await putState(env, s); await updatePinned(env); await clearPending(env, m.from.id);
    await send(env, m.chat.id, "✅ <b>Команда переименована</b>\n\nНовое название: <b>" + esc(text) + "</b>", adminKb()); return;
  }
  if (action.action === "points") {
    if (!/^-?\d+$/.test(text)) { await send(env, m.chat.id, "❗ Введи только число.\n\nНапример:\n<code>50</code>\n<code>-20</code>"); return; }
    const points = Number(text);
    if (!Number.isSafeInteger(points)) { await send(env, m.chat.id, "❗ Число слишком большое."); return; }
    const t = await team(env, action.team_id);
    if (!t) { await clearPending(env, m.from.id); await send(env, m.chat.id, "Команда не найдена."); return; }
    const score = await addPoints(env, t, points, m.from, "Ручное начисление");
    await updatePinned(env); await clearPending(env, m.from.id);
    await send(env, m.chat.id, "✅ <b>Баллы изменены</b>\n\nКоманда: <b>" + esc(t.name) + "</b>\nИзменение: <b>" + (points >= 0 ? "+" : "") + points + "</b>\nНовый счёт: <b>" + score + "</b>", adminKb());
  }
}
async function handleCallback(c, env) {
  const u = c.from;
  if (!isAdmin(u.id, env)) { await answer(env, c.id, "⛔ Эта функция доступна только администраторам.", true); return; }
  const d = c.data || "", chatId = c.message?.chat?.id, messageId = c.message?.message_id;
  if (!chatId || !messageId) { await answer(env, c.id); return; }
  if (d === "home") {
    await clearPending(env, u.id); await safeEdit(env, c, "👑 <b>Панель администратора пинг таблет кэмп</b>\n\nВыбери действие:", adminKb());
  } else if (d === "add_points") {
    await clearPending(env, u.id); await safeEdit(env, c, "➕ <b>Добавить баллы</b>\n\nВыбери команду:", teamKb(await teams(env), "points_team"));
  } else if (d.startsWith("points_team:")) {
    const t = await team(env, Number(d.split(":")[1]));
    if (!t) { await answer(env,c.id,"Команда не найдена.",true); return; }
    await clearPending(env, u.id); await safeEdit(env,c,"➕ <b>" + esc(t.name) + "</b>\n\nВыбери действие:",pointsKb(t.id));
  } else if (d.startsWith("win:")) {
    const t = await team(env, Number(d.split(":")[1]));
    if (!t) { await answer(env,c.id,"Команда не найдена.",true); return; }
    const score = await addPoints(env,t,100,u,"Победа");
    await updatePinned(env); await clearPending(env,u.id);
    await safeEdit(env,c,"🏆 <b>Победа засчитана!</b>\n\nКоманда: <b>"+esc(t.name)+"</b>\nИзменение: <b>+100</b>\nНовый счёт: <b>"+score+"</b>",adminKb());
    await answer(env,c.id,"+100 баллов добавлено"); return;
  } else if (d.startsWith("custom_points:")) {
    const t = await team(env,Number(d.split(":")[1]));
    if (!t) { await answer(env,c.id,"Команда не найдена.",true); return; }
    await setPending(env,u.id,"points",t.id);
    await safeEdit(env,c,"✏️ <b>"+esc(t.name)+"</b>\n\nВведи количество баллов числом.\n\nНапример:\n<code>50</code>\n<code>-20</code>",backKb());
  } else if (d === "scoreboard") {
    await clearPending(env,u.id); await safeEdit(env,c,await scoreboardText(env),adminKb());
  } else if (d === "history") {
    await clearPending(env,u.id);
    const rows = (await getState(env)).history.slice(0,50);
    let out = "📜 <b>История изменения баллов</b>\n\n";
    if (!rows.length) out += "Изменений пока нет.";
    else for (const row of rows) {
      const who = row.username ? "@"+row.username : (row.first_name || "id "+row.user_id);
      const sign = row.points >= 0 ? "+" : "";
      out += "👤 <b>"+esc(who)+"</b> → <b>"+esc(row.team_name)+"</b>: <b>"+sign+row.points+"</b> баллов\n";
      if (row.activity) out += "📝 "+esc(row.activity)+"\n";
      const dt = new Date(row.created_at);
      const dateText = Number.isNaN(dt.getTime()) ? row.created_at : new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(dt);
      out += "🕐 "+esc(dateText)+"\n\n";
    }
    await safeEdit(env,c,out,adminKb());
  } else if (d === "teams") {
    await clearPending(env,u.id);
    const list = await teams(env); let out = "👥 <b>КОМАНДЫ</b>\n\n";
    for (const t of list) out += "🏆 <b>"+esc(t.name)+"</b> — "+t.score+" баллов\n";
    out += "\nВыбери команду, чтобы изменить название:";
    await safeEdit(env,c,out,teamKb(list,"rename"));
  } else if (d.startsWith("rename:")) {
    const t = await team(env,Number(d.split(":")[1]));
    if (!t) { await answer(env,c.id,"Команда не найдена.",true); return; }
    await setPending(env,u.id,"rename",t.id);
    await safeEdit(env,c,"✏️ <b>Переименование команды</b>\n\nСейчас: <b>"+esc(t.name)+"</b>\n\nОтправь новое название:",backKb());
  }
  await answer(env,c.id);
}
async function handleUpdate(update, env) {
  if (update.message) await handleMessage(update.message,env);
  else if (update.callback_query) await handleCallback(update.callback_query,env);
}
