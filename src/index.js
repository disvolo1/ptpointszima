const ADMIN_IDS = new Set([128835770, 994383, 1121374935, 784976224, 786000737, 860227446]);
const DEFAULT_TEAMS = ["Да, это жестко", "эщкерешки", "3 дистрикт", "Райан Пингослинг", "Пив Таблет", "отдел подачи", "7Я", "Еще один пивной отряд", "99 ПРОБЛЕМ", "арбуз 10кг"];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({ ok: true, service: "ptpointszima-worker" });
    }
    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") return new Response("Not found", { status: 404 });
    if (!env.WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
      return new Response("Unauthorized", { status: 401 });
    }
    try {
      const update = await request.json();
      await initializeDatabase(env);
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
const send = (env, chat_id, text, reply_markup) => tg(env, "sendMessage", {
  chat_id, text, parse_mode: "HTML", ...(reply_markup ? { reply_markup } : {}),
});
const edit = (env, chat_id, message_id, text, reply_markup) => tg(env, "editMessageText", {
  chat_id, message_id, text, parse_mode: "HTML", ...(reply_markup ? { reply_markup } : {}),
});
const answer = (env, callback_query_id, text, show_alert) => tg(env, "answerCallbackQuery", {
  callback_query_id, ...(text ? { text } : {}), ...(show_alert ? { show_alert: true } : {}),
});
const pin = (env, chat_id, message_id) => tg(env, "pinChatMessage", { chat_id, message_id, disable_notification: true });
const isAdmin = id => ADMIN_IDS.has(Number(id));
const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const kb = rows => ({ inline_keyboard: rows });
const adminKb = () => kb([
  [{ text: "➕ Добавить баллы", callback_data: "add_points" }],
  [{ text: "🏆 Общий рейтинг", callback_data: "scoreboard" }],
  [{ text: "📜 История изменения баллов", callback_data: "history" }],
  [{ text: "✏️ Команды", callback_data: "teams" }],
]);
const backKb = () => kb([[{ text: "⬅️ Назад", callback_data: "home" }]]);
const teamKb = (teams, prefix) => kb(teams.map(t => [{
  text: prefix === "rename" ? "✏️ " + t.name : t.name,
  callback_data: prefix + ":" + t.id,
}]).concat([[{ text: "⬅️ Назад", callback_data: "home" }]]));
const pointsKb = id => kb([
  [{ text: "🏆 Победа +100", callback_data: "win:" + id }],
  [{ text: "✏️ Ввести баллы", callback_data: "custom_points:" + id }],
  [{ text: "⬅️ Выбрать другую команду", callback_data: "add_points" }],
]);

async function teams(env) {
  const r = await env.DB.prepare("SELECT id,name,score FROM teams ORDER BY id").all();
  return r.results || [];
}
async function team(env, id) {
  return env.DB.prepare("SELECT id,name,score FROM teams WHERE id=?").bind(id).first();
}
async function scoreboardConfig(env) {
  return env.DB.prepare("SELECT chat_id,message_id FROM scoreboard_config WHERE id=1").first();
}
async function deleteScoreboardConfig(env) {
  await env.DB.prepare("DELETE FROM scoreboard_config WHERE id=1").run();
}
async function saveScoreboardConfig(env, chatId, messageId) {
  await env.DB.prepare("INSERT INTO scoreboard_config(id,chat_id,message_id) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET chat_id=excluded.chat_id,message_id=excluded.message_id")
    .bind(chatId, messageId).run();
}
async function saveUser(env, user) {
  await env.DB.prepare("INSERT INTO users(id,username,first_name) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET username=excluded.username,first_name=excluded.first_name")
    .bind(user.id, user.username || null, user.first_name || null).run();
}
async function pending(env, userId) {
  return env.DB.prepare("SELECT action,team_id FROM pending_actions WHERE user_id=?").bind(userId).first();
}
async function setPending(env, userId, action, teamId) {
  await env.DB.prepare("INSERT INTO pending_actions(user_id,action,team_id) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET action=excluded.action,team_id=excluded.team_id")
    .bind(userId, action, teamId).run();
}
async function clearPending(env, userId) {
  await env.DB.prepare("DELETE FROM pending_actions WHERE user_id=?").bind(userId).run();
}
async function addPoints(env, t, points, user, activity) {
  const results = await env.DB.batch([
    env.DB.prepare("UPDATE teams SET score=score+? WHERE id=? RETURNING score").bind(points, t.id),
    env.DB.prepare("INSERT INTO points_history(team_id,team_name,points,new_score,user_id,username,first_name,activity) VALUES(?,?,?,(SELECT score FROM teams WHERE id=?),?,?,?,?)")
      .bind(t.id, t.name, points, t.id, user.id, user.username || null, user.first_name || null, activity || null),
  ]);
  const updated = results[0]?.results?.[0];
  return updated ? updated.score : null;
}
async function scoreboardText(env) {
  const list = (await teams(env)).sort((a,b) => Number(b.score)-Number(a.score));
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
  try {
    await edit(env, cb.message.chat.id, cb.message.message_id, text, keyboard);
  } catch (e) {
    if (!String(e.description || e.message).toLowerCase().includes("message is not modified")) throw e;
  }
}

async function handleMessage(m, env) {
  if (!m.from || !isAdmin(m.from.id)) return;
  const text = (m.text || "").trim();
  if (!text) return;

  if (text === "/setup_scoreboard" || text.startsWith("/setup_scoreboard@")) {
    if (!["group","supergroup"].includes(m.chat.type)) {
      await send(env, m.chat.id, "❌ Эту команду нужно выполнить в целевом групповом чате.");
      return;
    }
    const old = await scoreboardConfig(env);
    if (old) {
      try {
        await edit(env, old.chat_id, old.message_id, await scoreboardText(env));
        await pin(env, old.chat_id, old.message_id);
        if (String(old.chat_id) === String(m.chat.id)) {
          await send(env, m.chat.id, "✅ Закреплённый рейтинг уже настроен и обновлён.");
          return;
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
    await saveUser(env, m.from);
    await clearPending(env, m.from.id);
    await send(env, m.chat.id, "👑 <b>Панель администратора пинг таблет кэмп</b>\n\nВыбери действие:", adminKb());
    return;
  }

  const action = await pending(env, m.from.id);
  if (!action) return;

  if (action.action === "rename") {
    if (text.length > 50) {
      await send(env, m.chat.id, "❗ Название слишком длинное.\nМаксимум 50 символов.");
      return;
    }
    const r = await env.DB.prepare("UPDATE teams SET name=? WHERE id=?").bind(text, action.team_id).run();
    if (!r.meta.changes) {
      await clearPending(env, m.from.id);
      await send(env, m.chat.id, "Команда не найдена.");
      return;
    }
    await updatePinned(env);
    await clearPending(env, m.from.id);
    await send(env, m.chat.id, "✅ <b>Команда переименована</b>\n\nНовое название: <b>" + esc(text) + "</b>", adminKb());
    return;
  }

  if (action.action === "points") {
    if (!/^-?\d+$/.test(text)) {
      await send(env, m.chat.id, "❗ Введи только число.\n\nНапример:\n<code>50</code>\n<code>-20</code>");
      return;
    }
    const points = Number(text);
    if (!Number.isSafeInteger(points)) {
      await send(env, m.chat.id, "❗ Число слишком большое.");
      return;
    }
    const t = await team(env, action.team_id);
    if (!t) {
      await clearPending(env, m.from.id);
      await send(env, m.chat.id, "Команда не найдена.");
      return;
    }
    const score = await addPoints(env, t, points, m.from, "Ручное начисление");
    await updatePinned(env);
    await clearPending(env, m.from.id);
    await send(env, m.chat.id, "✅ <b>Баллы изменены</b>\n\nКоманда: <b>" + esc(t.name) + "</b>\nИзменение: <b>" + (points >= 0 ? "+" : "") + points + "</b>\nНовый счёт: <b>" + score + "</b>", adminKb());
  }
}

async function handleCallback(c, env) {
  const u = c.from;
  if (!isAdmin(u.id)) {
    await answer(env, c.id, "⛔ Эта функция доступна только администраторам.", true);
    return;
  }
  const d = c.data || "";
  const chatId = c.message?.chat?.id;
  const messageId = c.message?.message_id;
  if (!chatId || !messageId) { await answer(env, c.id); return; }

  if (d === "home") {
    await clearPending(env, u.id);
    await safeEdit(env, c, "👑 <b>Панель администратора пинг таблет кэмп</b>\n\nВыбери действие:", adminKb());
  } else if (d === "add_points") {
    await clearPending(env, u.id);
    await safeEdit(env, c, "➕ <b>Добавить баллы</b>\n\nВыбери команду:", teamKb(await teams(env), "points_team"));
  } else if (d.startsWith("points_team:")) {
    const t = await team(env, Number(d.split(":")[1]));
    if (!t) { await answer(env,c.id,"Команда не найдена.",true); return; }
    await clearPending(env, u.id);
    await safeEdit(env,c,"➕ <b>" + esc(t.name) + "</b>\n\nВыбери действие:",pointsKb(t.id));
  } else if (d.startsWith("win:")) {
    const t = await team(env, Number(d.split(":")[1]));
    if (!t) { await answer(env,c.id,"Команда не найдена.",true); return; }
    const score = await addPoints(env,t,100,u,"Победа");
    await updatePinned(env);
    await clearPending(env,u.id);
    await safeEdit(env,c,"🏆 <b>Победа засчитана!</b>\n\nКоманда: <b>"+esc(t.name)+"</b>\nИзменение: <b>+100</b>\nНовый счёт: <b>"+score+"</b>",adminKb());
    await answer(env,c.id,"+100 баллов добавлено");
    return;
  } else if (d.startsWith("custom_points:")) {
    const t = await team(env,Number(d.split(":")[1]));
    if (!t) { await answer(env,c.id,"Команда не найдена.",true); return; }
    await setPending(env,u.id,"points",t.id);
    await safeEdit(env,c,"✏️ <b>"+esc(t.name)+"</b>\n\nВведи количество баллов числом.\n\nНапример:\n<code>50</code>\n<code>-20</code>",backKb());
  } else if (d === "scoreboard") {
    await clearPending(env,u.id);
    await safeEdit(env,c,await scoreboardText(env),adminKb());
  } else if (d === "history") {
    await clearPending(env,u.id);
    const r = await env.DB.prepare("SELECT * FROM points_history ORDER BY id DESC LIMIT 50").all();
    let out = "📜 <b>История изменения баллов</b>\n\n";
    if (!r.results?.length) out += "Изменений пока нет.";
    else for (const row of r.results) {
      const who = row.username ? "@"+row.username : (row.first_name || "id "+row.user_id);
      const sign = row.points >= 0 ? "+" : "";
      out += "👤 <b>"+esc(who)+"</b> → <b>"+esc(row.team_name)+"</b>: <b>"+sign+row.points+"</b> баллов\n";
      if (row.activity) out += "📝 "+esc(row.activity)+"\n";
      const dt = new Date(String(row.created_at || "").replace(" ","T")+"Z");
      const dateText = Number.isNaN(dt.getTime()) ? String(row.created_at || "") :
        new Intl.DateTimeFormat("ru-RU",{timeZone:"Europe/Moscow",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(dt);
      out += "🕐 "+esc(dateText)+"\n\n";
    }
    await safeEdit(env,c,out,adminKb());
  } else if (d === "teams") {
    await clearPending(env,u.id);
    const list = await teams(env);
    let out = "👥 <b>КОМАНДЫ</b>\n\n";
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
async function initializeDatabase(env) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS count FROM teams").first();
  if (Number(row?.count || 0) === 0) {
    await env.DB.batch(DEFAULT_TEAMS.map(name => env.DB.prepare("INSERT INTO teams(name,score) VALUES(?,0)").bind(name)));
  }
}
