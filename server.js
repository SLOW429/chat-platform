const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const fs = require("fs");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const PORT = process.env.PORT || 3000;
const OWNER_NAME = "wegza";
const OWNER_PASSWORD = "125979!@";

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const UPLOADS_DIR = path.join(PUBLIC_DIR, "uploads");
const DATA_DIR = path.join(ROOT, "data");
const DATA_FILE = path.join(DATA_DIR, "chat-data.json");

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });

app.use(express.static(PUBLIC_DIR));
app.use(express.json({ limit: "10mb" }));

function loadStore() {
  if (!fs.existsSync(DATA_FILE)) {
    return {
      usersByName: {},
      publicMessages: [],
      privateThreads: {},
      pinnedMessages: []
    };
  }
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch {
    return {
      usersByName: {},
      publicMessages: [],
      privateThreads: {},
      pinnedMessages: []
    };
  }
}

let store = loadStore();
const sessions = new Map();

const MAX_PUBLIC_HISTORY = 200;
const MAX_PRIVATE_HISTORY = 100;
const MAX_MESSAGE_LENGTH = 800;
const MESSAGE_LIMIT_WINDOW_MS = 10000;
const MESSAGE_LIMIT_COUNT = 10;
const blockedWords = ["badword", "شتيمة", "سب", "curse"];

function saveStore() {
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2), "utf8");
}

function normalizeName(name = "") {
  return String(name).trim().replace(/\s+/g, " ").slice(0, 24);
}

function sanitizeText(text = "") {
  let safe = String(text).trim().slice(0, MAX_MESSAGE_LENGTH);
  for (const word of blockedWords) {
    safe = safe.replace(new RegExp(word, "gi"), "***");
  }
  return safe;
}

function assignBadge(name) {
  const lower = name.toLowerCase();
  if (lower === OWNER_NAME) return "Owner";
  if (["admin", "administrator"].includes(lower)) return "Admin";
  if (["mod", "moderator"].includes(lower)) return "Moderator";
  if (lower.includes("vip")) return "VIP";
  return "Member";
}

function getThreadKey(a, b) {
  return [a.toLowerCase(), b.toLowerCase()].sort().join("::");
}

function pushLimited(arr, item, max) {
  arr.push(item);
  while (arr.length > max) arr.shift();
}

function getOnlineUsers() {
  return [...sessions.values()].map((u) => ({
    id: u.id,
    name: u.name,
    badge: u.badge,
    avatar: u.avatar || "",
    online: true
  }));
}

function isSpamming(user) {
  const now = Date.now();
  user.rateTimestamps = user.rateTimestamps.filter((t) => now - t < MESSAGE_LIMIT_WINDOW_MS);
  if (user.rateTimestamps.length >= MESSAGE_LIMIT_COUNT) return true;
  user.rateTimestamps.push(now);
  return false;
}

function saveBase64Image(dataUrl, prefix = "img") {
  if (!dataUrl || typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/")) return "";
  const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return "";
  const extRaw = match[1].toLowerCase();
  const ext = extRaw === "jpeg" ? "jpg" : extRaw;
  const base64 = match[2];
  const buffer = Buffer.from(base64, "base64");
  if (buffer.length > 5 * 1024 * 1024) return "";
  const filename = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);
  return `/uploads/${filename}`;
}

function createMessage({
  type,
  from,
  to = null,
  text = "",
  badge = "Member",
  avatar = "",
  image = "",
  gif = "",
  replyTo = null
}) {
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    from,
    to,
    badge,
    avatar,
    text: sanitizeText(text),
    image,
    gif,
    replyTo,
    reactions: {},
    createdAt: new Date().toISOString()
  };
}

io.on("connection", (socket) => {
  socket.on("join", ({ name, password = "", avatarData = "" }, ack) => {
    try {
      const cleanName = normalizeName(name);
      if (!cleanName || cleanName.length < 2) {
        return ack?.({ ok: false, error: "الاسم قصير أو فاضي." });
      }

      if (cleanName.toLowerCase() === OWNER_NAME && password !== OWNER_PASSWORD) {
        return ack?.({ ok: false, error: "باسورد Wegza غلط." });
      }

      const nameTaken = [...sessions.values()].some(
        (u) => u.name.toLowerCase() === cleanName.toLowerCase()
      );
      if (nameTaken) return ack?.({ ok: false, error: "الاسم مستخدم بالفعل." });

      const persisted = store.usersByName[cleanName.toLowerCase()] || {};
      let avatar = persisted.avatar || "";
      if (avatarData) {
        const saved = saveBase64Image(avatarData, "avatar");
        if (saved) avatar = saved;
      }

      const user = {
        id: socket.id,
        name: cleanName,
        badge: assignBadge(cleanName),
        avatar,
        rateTimestamps: []
      };

      sessions.set(socket.id, user);
      socket.join("public-room");

      store.usersByName[cleanName.toLowerCase()] = {
        name: cleanName,
        badge: user.badge,
        avatar: user.avatar
      };
      saveStore();

      const systemMessage = createMessage({
        type: "system",
        from: "System",
        text: `${cleanName} دخل الشات.`,
        badge: "System"
      });

      pushLimited(store.publicMessages, systemMessage, MAX_PUBLIC_HISTORY);
      saveStore();

      ack?.({
        ok: true,
        user: { id: user.id, name: user.name, badge: user.badge, avatar: user.avatar },
        publicMessages: store.publicMessages,
        pinnedMessages: store.pinnedMessages,
        onlineUsers: getOnlineUsers()
      });

      io.to("public-room").emit("presence:update", getOnlineUsers());
      io.to("public-room").emit("message:new", systemMessage);
    } catch {
      ack?.({ ok: false, error: "فشل الدخول." });
    }
  });

  socket.on("profile:update-avatar", ({ avatarData }, ack) => {
    const user = sessions.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });

    const saved = saveBase64Image(avatarData, "avatar");
    if (!saved) return ack?.({ ok: false, error: "الصورة غير صالحة." });

    user.avatar = saved;
    store.usersByName[user.name.toLowerCase()] = {
      name: user.name,
      badge: user.badge,
      avatar: user.avatar
    };
    saveStore();

    io.emit("presence:update", getOnlineUsers());
    io.to(socket.id).emit("profile:self", {
      id: user.id,
      name: user.name,
      badge: user.badge,
      avatar: user.avatar
    });

    ack?.({ ok: true, avatar: user.avatar });
  });

  socket.on("message:public", ({ text = "", imageData = "", gif = "", replyTo = null }, ack) => {
    const user = sessions.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });
    if (isSpamming(user)) return ack?.({ ok: false, error: "بتبعت بسرعة زيادة." });

    const clean = sanitizeText(text);
    const image = imageData ? saveBase64Image(imageData, "msg") : "";
    const cleanGif = String(gif || "").trim().slice(0, 1000);

    if (!clean && !image && !cleanGif) {
      return ack?.({ ok: false, error: "مفيش محتوى يتبعت." });
    }

    const msg = createMessage({
      type: "public",
      from: user.name,
      text: clean,
      badge: user.badge,
      avatar: user.avatar,
      image,
      gif: cleanGif,
      replyTo
    });

    pushLimited(store.publicMessages, msg, MAX_PUBLIC_HISTORY);
    saveStore();

    io.to("public-room").emit("message:new", msg);
    ack?.({ ok: true, message: msg });
  });

  socket.on("message:private", ({ toName, text = "", imageData = "", gif = "", replyTo = null }, ack) => {
    const user = sessions.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });
    if (isSpamming(user)) return ack?.({ ok: false, error: "بتبعت بسرعة زيادة." });

    const target = [...sessions.values()].find(
      (u) => u.name.toLowerCase() === String(toName || "").toLowerCase()
    );
    if (!target) return ack?.({ ok: false, error: "المستخدم غير موجود أو غير متصل." });
    if (target.id === socket.id) return ack?.({ ok: false, error: "لا تبعت لنفسك." });

    const clean = sanitizeText(text);
    const image = imageData ? saveBase64Image(imageData, "pm") : "";
    const cleanGif = String(gif || "").trim().slice(0, 1000);

    if (!clean && !image && !cleanGif) {
      return ack?.({ ok: false, error: "مفيش محتوى يتبعت." });
    }

    const msg = createMessage({
      type: "private",
      from: user.name,
      to: target.name,
      text: clean,
      badge: user.badge,
      avatar: user.avatar,
      image,
      gif: cleanGif,
      replyTo
    });

    const key = getThreadKey(user.name, target.name);
    if (!store.privateThreads[key]) store.privateThreads[key] = [];
    pushLimited(store.privateThreads[key], msg, MAX_PRIVATE_HISTORY);
    saveStore();

    io.to(socket.id).emit("message:private:new", msg);
    io.to(target.id).emit("message:private:new", msg);
    ack?.({ ok: true, message: msg });
  });

  socket.on("thread:get", ({ withUser }, ack) => {
    const user = sessions.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });
    if (!withUser) return ack?.({ ok: false, error: "المستخدم غير محدد." });

    const key = getThreadKey(user.name, withUser);
    ack?.({ ok: true, messages: store.privateThreads[key] || [] });
  });

  socket.on("message:react", ({ messageId, emoji }, ack) => {
    const user = sessions.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });

    const msg = store.publicMessages.find((m) => m.id === messageId);
    if (!msg) return ack?.({ ok: false, error: "الرسالة غير موجودة." });

    if (!msg.reactions) msg.reactions = {};
    if (!msg.reactions[emoji]) msg.reactions[emoji] = [];
    const already = msg.reactions[emoji].includes(user.name);

    if (already) {
      msg.reactions[emoji] = msg.reactions[emoji].filter((n) => n !== user.name);
      if (!msg.reactions[emoji].length) delete msg.reactions[emoji];
    } else {
      msg.reactions[emoji].push(user.name);
    }

    saveStore();
    io.to("public-room").emit("message:reactions", { messageId, reactions: msg.reactions });
    ack?.({ ok: true, reactions: msg.reactions });
  });

  socket.on("message:pin", ({ messageId }, ack) => {
    const user = sessions.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });

    const allowed = ["Owner", "Admin", "Moderator"].includes(user.badge);
    if (!allowed) return ack?.({ ok: false, error: "ليس لديك صلاحية." });

    const found = store.publicMessages.find((m) => m.id === messageId);
    if (!found) return ack?.({ ok: false, error: "الرسالة غير موجودة." });

    const exists = store.pinnedMessages.some((m) => m.id === messageId);
    if (exists) return ack?.({ ok: false, error: "مثبتة بالفعل." });

    store.pinnedMessages.unshift(found);
    while (store.pinnedMessages.length > 5) store.pinnedMessages.pop();
    saveStore();

    io.to("public-room").emit("pins:update", store.pinnedMessages);
    ack?.({ ok: true, pinnedMessages: store.pinnedMessages });
  });

  socket.on("typing:public", () => {
    const user = sessions.get(socket.id);
    if (!user) return;
    socket.to("public-room").emit("typing:public", { name: user.name });
  });

  socket.on("typing:private", ({ toName }) => {
    const user = sessions.get(socket.id);
    if (!user) return;
    const target = [...sessions.values()].find(
      (u) => u.name.toLowerCase() === String(toName || "").toLowerCase()
    );
    if (!target) return;
    io.to(target.id).emit("typing:private", { from: user.name });
  });

  socket.on("disconnect", () => {
    const user = sessions.get(socket.id);
    if (!user) return;

    sessions.delete(socket.id);

    const systemMessage = createMessage({
      type: "system",
      from: "System",
      text: `${user.name} خرج من الشات.`,
      badge: "System"
    });

    pushLimited(store.publicMessages, systemMessage, MAX_PUBLIC_HISTORY);
    saveStore();

    io.to("public-room").emit("presence:update", getOnlineUsers());
    io.to("public-room").emit("message:new", systemMessage);
  });
});

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});