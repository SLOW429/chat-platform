const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

const PORT = process.env.PORT || 3000;
const OWNER_NAME = "wegza";
const OWNER_PASSWORD = "125979!@";

app.use(express.static(path.join(__dirname, "public")));

const users = new Map(); // socketId -> user
const publicMessages = [];
const privateThreads = new Map(); // threadKey -> messages
const pinnedMessages = [];
const mutedUsers = new Set();
const bannedUsers = new Set();

const MAX_PUBLIC_HISTORY = 150;
const MAX_PRIVATE_HISTORY = 60;
const MESSAGE_LIMIT_WINDOW_MS = 10_000;
const MESSAGE_LIMIT_COUNT = 8;
const MAX_MESSAGE_LENGTH = 500;

const blockedWords = ["badword", "شتيمة", "سب", "curse"];
const reservedNames = new Set(["system", "admin", "owner"]);

const ALL_BADGES = [
  "Owner",
  "Founder",
  "Co-Owner",
  "Super Admin",
  "Admin",
  "Moderator",
  "VIP",
  "Elite",
  "Verified",
  "Developer",
  "Support",
  "Member"
];

function sanitizeText(text = "") {
  let safe = String(text).trim().slice(0, MAX_MESSAGE_LENGTH);
  for (const word of blockedWords) {
    safe = safe.replace(new RegExp(word, "gi"), "***");
  }
  return safe;
}

function normalizeName(name = "") {
  return String(name).trim().replace(/\s+/g, " ").slice(0, 24);
}

function assignBadge(name) {
  const lower = name.toLowerCase();
  if (lower === OWNER_NAME) return "Owner";
  if (["admin", "administrator"].includes(lower)) return "Admin";
  if (["mod", "moderator"].includes(lower)) return "Moderator";
  if (lower.includes("vip")) return "VIP";
  return "Member";
}

function createMessage({ type, from, to = null, text, replyTo = null, badge = "Member" }) {
  return {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type,
    from,
    to,
    badge,
    text: sanitizeText(text),
    replyTo,
    createdAt: new Date().toISOString()
  };
}

function getThreadKey(a, b) {
  return [a.toLowerCase(), b.toLowerCase()].sort().join("::");
}

function pushLimited(arr, item, max) {
  arr.push(item);
  while (arr.length > max) arr.shift();
}

function getOnlineUsers() {
  return [...users.values()].map((u) => ({
    id: u.id,
    name: u.name,
    badge: u.badge,
    muted: mutedUsers.has(u.name.toLowerCase()),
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

function isOwner(user) {
  return user && user.name.toLowerCase() === OWNER_NAME && user.badge === "Owner";
}

function deletePublicMessage(messageId) {
  const index = publicMessages.findIndex((m) => m.id === messageId);
  if (index === -1) return null;

  const deleted = publicMessages[index];
  publicMessages.splice(index, 1);

  const pinIndex = pinnedMessages.findIndex((m) => m.id === messageId);
  if (pinIndex !== -1) pinnedMessages.splice(pinIndex, 1);

  return deleted;
}

io.on("connection", (socket) => {
  socket.on("join", ({ name, password = "" }, ack) => {
    try {
      const cleanName = normalizeName(name);
      const lower = cleanName.toLowerCase();

      if (!cleanName || cleanName.length < 2) {
        return ack?.({ ok: false, error: "الاسم قصير أو فاضي." });
      }

      if (reservedNames.has(lower)) {
        return ack?.({ ok: false, error: "الاسم محجوز." });
      }

      if (bannedUsers.has(lower)) {
        return ack?.({ ok: false, error: "أنت محظور." });
      }

      if (lower === OWNER_NAME && password !== OWNER_PASSWORD) {
        return ack?.({ ok: false, error: "باسورد Wegza غلط." });
      }

      const nameTaken = [...users.values()].some((u) => u.name.toLowerCase() === lower);
      if (nameTaken) {
        return ack?.({ ok: false, error: "الاسم مستخدم بالفعل." });
      }

      const user = {
        id: socket.id,
        name: cleanName,
        badge: assignBadge(cleanName),
        rateTimestamps: []
      };

      users.set(socket.id, user);
      socket.join("public-room");

      const systemMessage = createMessage({
        type: "system",
        from: "System",
        text: `${cleanName} دخل الشات.`,
        badge: "System"
      });

      pushLimited(publicMessages, systemMessage, MAX_PUBLIC_HISTORY);

      ack?.({
        ok: true,
        user: { id: user.id, name: user.name, badge: user.badge },
        publicMessages,
        pinnedMessages,
        onlineUsers: getOnlineUsers(),
        allBadges: ALL_BADGES
      });

      io.to("public-room").emit("presence:update", getOnlineUsers());
      io.to("public-room").emit("message:new", systemMessage);
    } catch {
      ack?.({ ok: false, error: "فشل الدخول." });
    }
  });

  socket.on("message:public", ({ text, replyTo = null }, ack) => {
    const user = users.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });
    if (mutedUsers.has(user.name.toLowerCase())) {
      return ack?.({ ok: false, error: "أنت مكتوم." });
    }
    if (isSpamming(user)) {
      return ack?.({ ok: false, error: "أنت بتبعت بسرعة زيادة." });
    }

    const clean = sanitizeText(text);
    if (!clean) return ack?.({ ok: false, error: "الرسالة فاضية." });

    const msg = createMessage({
      type: "public",
      from: user.name,
      text: clean,
      replyTo,
      badge: user.badge
    });

    pushLimited(publicMessages, msg, MAX_PUBLIC_HISTORY);
    io.to("public-room").emit("message:new", msg);
    ack?.({ ok: true, message: msg });
  });

  socket.on("message:private", ({ toName, text, replyTo = null }, ack) => {
    const user = users.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });
    if (mutedUsers.has(user.name.toLowerCase())) {
      return ack?.({ ok: false, error: "أنت مكتوم." });
    }
    if (isSpamming(user)) {
      return ack?.({ ok: false, error: "أنت بتبعت بسرعة زيادة." });
    }

    const target = [...users.values()].find(
      (u) => u.name.toLowerCase() === String(toName || "").toLowerCase()
    );

    if (!target) return ack?.({ ok: false, error: "المستخدم غير موجود أو غير متصل." });
    if (target.id === socket.id) return ack?.({ ok: false, error: "لا تبعت لنفسك." });

    const clean = sanitizeText(text);
    if (!clean) return ack?.({ ok: false, error: "الرسالة فاضية." });

    const msg = createMessage({
      type: "private",
      from: user.name,
      to: target.name,
      text: clean,
      replyTo,
      badge: user.badge
    });

    const threadKey = getThreadKey(user.name, target.name);
    if (!privateThreads.has(threadKey)) privateThreads.set(threadKey, []);
    pushLimited(privateThreads.get(threadKey), msg, MAX_PRIVATE_HISTORY);

    io.to(socket.id).emit("message:private:new", msg);
    io.to(target.id).emit("message:private:new", msg);
    ack?.({ ok: true, message: msg });
  });

  socket.on("thread:get", ({ withUser }, ack) => {
    const user = users.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });
    if (!withUser) return ack?.({ ok: false, error: "المستخدم غير محدد." });

    const threadKey = getThreadKey(user.name, withUser);
    ack?.({ ok: true, messages: privateThreads.get(threadKey) || [] });
  });

  socket.on("typing:public", () => {
    const user = users.get(socket.id);
    if (!user || mutedUsers.has(user.name.toLowerCase())) return;
    socket.to("public-room").emit("typing:public", { name: user.name });
  });

  socket.on("typing:private", ({ toName }) => {
    const user = users.get(socket.id);
    if (!user || mutedUsers.has(user.name.toLowerCase())) return;

    const target = [...users.values()].find(
      (u) => u.name.toLowerCase() === String(toName || "").toLowerCase()
    );
    if (!target) return;

    io.to(target.id).emit("typing:private", { from: user.name });
  });

  socket.on("message:pin", ({ messageId }, ack) => {
    const user = users.get(socket.id);
    if (!user) return ack?.({ ok: false, error: "لازم تدخل الأول." });

    const allowed = ["Owner", "Admin", "Moderator", "Super Admin", "Co-Owner"].includes(user.badge);
    if (!allowed) return ack?.({ ok: false, error: "ليس لديك صلاحية التثبيت." });

    const found = publicMessages.find((m) => m.id === messageId);
    if (!found) return ack?.({ ok: false, error: "الرسالة غير موجودة." });

    const exists = pinnedMessages.some((m) => m.id === messageId);
    if (exists) return ack?.({ ok: false, error: "الرسالة مثبتة بالفعل." });

    pinnedMessages.unshift(found);
    while (pinnedMessages.length > 5) pinnedMessages.pop();

    io.to("public-room").emit("pins:update", pinnedMessages);
    ack?.({ ok: true, pinnedMessages });
  });

  socket.on("admin:set-badge", ({ targetName, badge }, ack) => {
    const actor = users.get(socket.id);
    if (!isOwner(actor)) return ack?.({ ok: false, error: "صلاحية Owner فقط." });

    const cleanTarget = normalizeName(targetName);
    const cleanBadge = String(badge || "").trim();

    if (!cleanTarget) return ack?.({ ok: false, error: "اسم الهدف فاضي." });
    if (!ALL_BADGES.includes(cleanBadge)) {
      return ack?.({ ok: false, error: "شارة غير صالحة." });
    }
    if (cleanTarget.toLowerCase() === OWNER_NAME && cleanBadge !== "Owner") {
      return ack?.({ ok: false, error: "لا يمكنك تغيير شارة الونير." });
    }

    const target = [...users.values()].find(
      (u) => u.name.toLowerCase() === cleanTarget.toLowerCase()
    );
    if (!target) return ack?.({ ok: false, error: "العضو غير متصل." });

    target.badge = cleanBadge;
    io.to(target.id).emit("self:update", { badge: cleanBadge });
    io.to("public-room").emit("presence:update", getOnlineUsers());

    ack?.({ ok: true, onlineUsers: getOnlineUsers() });
  });

  socket.on("admin:delete-message", ({ messageId }, ack) => {
    const actor = users.get(socket.id);
    if (!isOwner(actor)) return ack?.({ ok: false, error: "صلاحية Owner فقط." });

    const deleted = deletePublicMessage(messageId);
    if (!deleted) return ack?.({ ok: false, error: "الرسالة غير موجودة." });

    io.to("public-room").emit("messages:replace", publicMessages);
    io.to("public-room").emit("pins:update", pinnedMessages);

    ack?.({ ok: true, publicMessages });
  });

  socket.on("admin:mute", ({ targetName }, ack) => {
    const actor = users.get(socket.id);
    if (!isOwner(actor)) return ack?.({ ok: false, error: "صلاحية Owner فقط." });

    const cleanTarget = normalizeName(targetName).toLowerCase();
    if (!cleanTarget || cleanTarget === OWNER_NAME) {
      return ack?.({ ok: false, error: "هدف غير صالح." });
    }

    mutedUsers.add(cleanTarget);
    io.to("public-room").emit("presence:update", getOnlineUsers());
    ack?.({ ok: true });
  });

  socket.on("admin:unmute", ({ targetName }, ack) => {
    const actor = users.get(socket.id);
    if (!isOwner(actor)) return ack?.({ ok: false, error: "صلاحية Owner فقط." });

    mutedUsers.delete(normalizeName(targetName).toLowerCase());
    io.to("public-room").emit("presence:update", getOnlineUsers());
    ack?.({ ok: true });
  });

  socket.on("admin:kick", ({ targetName }, ack) => {
    const actor = users.get(socket.id);
    if (!isOwner(actor)) return ack?.({ ok: false, error: "صلاحية Owner فقط." });

    const targetEntry = [...users.entries()].find(
      ([, u]) => u.name.toLowerCase() === normalizeName(targetName).toLowerCase()
    );
    if (!targetEntry) return ack?.({ ok: false, error: "العضو غير متصل." });

    const [targetSocketId, targetUser] = targetEntry;
    if (targetUser.name.toLowerCase() === OWNER_NAME) {
      return ack?.({ ok: false, error: "لا يمكنك طرد الونير." });
    }

    io.to(targetSocketId).emit("force:logout", { reason: "تم طردك بواسطة الونير." });
    io.sockets.sockets.get(targetSocketId)?.disconnect(true);

    ack?.({ ok: true });
  });

  socket.on("admin:ban", ({ targetName }, ack) => {
    const actor = users.get(socket.id);
    if (!isOwner(actor)) return ack?.({ ok: false, error: "صلاحية Owner فقط." });

    const cleanTarget = normalizeName(targetName).toLowerCase();
    if (!cleanTarget || cleanTarget === OWNER_NAME) {
      return ack?.({ ok: false, error: "هدف غير صالح." });
    }

    bannedUsers.add(cleanTarget);

    const targetEntry = [...users.entries()].find(([, u]) => u.name.toLowerCase() === cleanTarget);
    if (targetEntry) {
      const [targetSocketId] = targetEntry;
      io.to(targetSocketId).emit("force:logout", { reason: "تم حظرك بواسطة الونير." });
      io.sockets.sockets.get(targetSocketId)?.disconnect(true);
    }

    ack?.({ ok: true });
  });

  socket.on("admin:unban", ({ targetName }, ack) => {
    const actor = users.get(socket.id);
    if (!isOwner(actor)) return ack?.({ ok: false, error: "صلاحية Owner فقط." });

    bannedUsers.delete(normalizeName(targetName).toLowerCase());
    ack?.({ ok: true });
  });

  socket.on("disconnect", () => {
    const user = users.get(socket.id);
    if (!user) return;

    users.delete(socket.id);

    const systemMessage = createMessage({
      type: "system",
      from: "System",
      text: `${user.name} خرج من الشات.`,
      badge: "System"
    });

    pushLimited(publicMessages, systemMessage, MAX_PUBLIC_HISTORY);
    io.to("public-room").emit("presence:update", getOnlineUsers());
    io.to("public-room").emit("message:new", systemMessage);
  });
});

server.listen(PORT, () => {
  console.log(`Server running on http://0.0.0.0:${PORT}`);
});
