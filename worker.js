/**
 * Telegram 双向客服机器人 - Cloudflare Workers 完整版
 * 作者：TG @ziixiix（https://t.me/ziixiix）
 *
 * Cloudflare 配置：
 *   BOT_TOKEN       Secret：BotFather 机器人 Token
 *   ADMIN_CHAT_ID   Variable：管理群 chat_id
 *   WEBHOOK_SECRET  Secret：与 Telegram setWebhook 的 secret_token 完全一致相当于自己设置的密钥
 *   BOT_DATA        KV 绑定名称（必须是 BOT_DATA）
 *   CAS_API_KEY     Secret（可选）：Combot CAS 反广告平台密钥，
 *                   在 combot.org 设置 → 开发者里获取；不填则
 *                   只用免密钥的 LOLS + 神膠 GKY 托底。
 *   BOT_DB          D1 绑定名称（必填）：存聊天热数据（去重、
 *                   消息对应关系、用户资料/状态、刷屏与验证
 *                   临时状态）、反广告查询缓存与解封申请记录。
 *                   未绑定时机器人拒绝处理更新（/health 报错），
 *                   不再退回 KV——KV 免费版每天仅 1000 次写入，
 *                   聊天热数据走 KV 很容易写爆；KV 只留配置、
 *                   封禁记录等低频数据。
 *
 * 管理群必须开启话题选项，并将机器人设为管理员。
 *
 * 管理命令（管理群 General 和用户专属话题均可用）：
 * 关键词过滤开启时，命中屏蔽词即永久封禁，没有单独的自动封禁
 *   开关或窗口/次数配置，需管理员手动 /unban；过滤关闭则不检测。
 *   静默封禁（/silent_ban_on、/silent_ban_off）开启时，命中封禁
 *   不发任何提醒（管理群与被封用户都不发，新用户也不建话题）；
 *   关闭时照常在话题里提醒。每次封禁都记录时间、原因与原文
 *   （ban_info:<用户ID>），/banned 分页看名单，
 *   /banned <ID或@用户名> 看详情。
 *
 * 刷屏禁言：
 *   统计用户发消息的条数（不看内容），窗口内达到次数就禁言，
 *   禁言期间消息静默丢弃。禁言时长省略 = 永久；/spam_reset 解除。
 *   默认关闭；先 /spam_set 设置规则，再 /spam_on 开启。
 *
 * 命令菜单（setMyCommands 分级注册）：
 *   普通用户（私聊/默认）只看到 /start；
 *   OWNER_ID 绑定唯一配置者。管理群中的 /ban 和 /unban 仅对本人可用。
 *   菜单按机器人、绑定群及所有者自动注册。
 *
 * 消息编辑同步：
 *   用户或管理员编辑一条已转发消息时，另一侧的机器人副本同步修改
 *   （文字、媒体说明、媒体替换均可）。对应关系在转发时写入 D1
 *   hot_kv（emap:<chatId>:<messageId>，3 天过期；
 *   读取时 D1 未命中会兜底查 KV，部署前消息的编辑同步不断）。
 *   删除消息 Telegram 不向机器人推送通知，无法同步。
 *   注意：webhook 的 allowed_updates 必须包含 edited_message，编辑事件
 *   才会推送；Worker 首次处理更新时自检并自动补齐（ensureWebhook）。
 *
 * 话题失效自愈：管理员删掉某用户话题后，该用户再发消息时机器人会
 * 识别 thread not found 报错，清掉旧映射、自动重建话题并重发，
 * 不再丢消息（思路来自用户 @zxj868 的反馈与修复稿）。
 *
 * 资料卡容错：新话题的资料卡发送失败不再中断转发（重试一次后只记
 * 日志）；验证后的扣留消息转发逐条隔离，单条失败不连累其余。
 * 若资料卡失败是因为新话题刚建好却报 thread not found（话题在列表
 * 里存在、但 Telegram 拒绝写入），建话题时会当场删映射重建一个
 * 话题并把资料卡发进新话题，不再留下空壳话题。
 *
 * 用户主页链接：新用户会话卡片与资料更新卡片带「👤 查看用户主页」
 * 按钮（tg://user?id=<用户ID>），没有 @用户名的用户也能点开主页。
 *
 * 私聊真人验证：未验证用户（新老一视同仁）私聊时消息直接丢弃，机器人
 * 发带两个并排按钮的提示：「🧩 滑动验证」打开小程序验证页，只做
 * 滑块拼图（图片由 Worker 本地按种子生成 PNG，缺口横坐标只存
 * 服务端）；「🧮 答题验证」直接在聊天里答一道三数加减题
 * （a ± b ± c = ?，答案在 0–20 内，正确答案只存服务端），全程在
 * Telegram 内、不依赖外部网络（验证页在部分网络打不开时的路）。
 * 通过后免验证，用户需重新发送之前的消息。BotFather 无需开启
 * Mini App，内联 web_app 按钮直接打开 Worker 的 /verify 页面。
 * 答错 3 次与滑块共用 60 秒冷却（vcool:），题目 5 分钟过期。
 *
 * 反广告平台拦截（/antispam 面板选强度：关闭/宽松/标准/严格）：
 *   新用户首次联系时按 TGID 查询 Combot CAS（需 CAS_API_KEY）
 *   与 LOLS（免密钥托底）两个反广告名单，命中标记按强度处置：
 *   宽松=单平台标记只在话题提醒、双平台标记才封；标准=任一
 *   标记即静默封禁（不建话题、管理群不提醒），但通知用户原因
 *   并给一次解封申诉机会（滑动验证 → 提交说明 → 管理群按钮
 *   审核，通过解封并加白名单，不通过继续封禁，机会只有一次）；
 *   严格=标准 + 已验证老用户也复查。查询结果缓存存 D1：
 *   未标记缓存 7 天，标记缓存 30 天。
 *
 * 默认屏蔽词：新部署首次启动自动写入内置默认词表并在管理群
 *   通知一次；/words 查看，/addword、/delword 自定义修改。
 *   已有词表的实例不受影响。
 *
 * 表情回应同步：管理员在话题里给用户消息点表情，用户侧原消息
 *   同步出现（显示为机器人点的）；用户点管理员消息，话题里
 *   那条同步。取消回应同样同步。webhook 的 allowed_updates
 *   必须包含 message_reaction，ensureWebhook 会自动补齐。
 */

const TG_API = "https://api.telegram.org";


const ADMIN_HELP_TEXT = [
  "/source 参数 名称 - 生成来源链接",
  "机器人管理指令：",
  "",
  "/settings - 打开设置",
  "/welcome 语言代码 - 编辑欢迎语",
  "/ack - 设置转发成功回执",
  "/returning - 已验证用户再次启动时的欢迎语",
  "/verify - 验证提示",
  "/verified - 验证成功后的正文",
  "/blocked - 封禁回执",
  "管理群保留 /ban 和 /unban",

  "/words - 查看使用屏蔽词",
  "/addword 关键词 - 添加屏蔽词",
  "/delword 关键词 - 删除屏蔽词",
  "/filter_on - 开启过滤",
  "/filter_off - 关闭过滤",
  "/silent_ban_on - 开启静默封禁",
  "/silent_ban_off - 关闭静默封禁",
  "/antispam - 反广告拦截强度🛡️",
  "/banned - 封禁名单+ID/用户名查看详情",
  "",
  "/spam_set 1m 5 10m - 设置刷屏禁言规则",
  "/spam_reset - 清空计数/解除禁言",
  "/spam_on - 开启刷屏禁言",
  "/spam_off - 关闭刷屏禁言",
  "",
  "/stats - 统计与设置",
  "/help - 查看所有指令",
  "/ping - 检查状态",
  "/setmenu - 刷新菜单",
  "",
  "时间单位支持s、m、h、d，例如 1m、10m、1h。",
].join("\n");

// 普通用户可见的命令（私聊与默认菜单）：只有 /start，/help 已去掉。
const USER_COMMANDS = [
  { command: "start", description: "开始使用" }
];

// 管理命令全集：用于菜单注册、私聊侧拦截与命令识别。
const ADMIN_COMMANDS = [
  { command: "stats", description: "统计与设置" },
  { command: "ban", description: "封禁该用户" },
  { command: "unban", description: "解除封禁" },
  { command: "words", description: "查看使用屏蔽词" },
  { command: "addword", description: "添加屏蔽词" },
  { command: "delword", description: "删除屏蔽词" },
  { command: "filter_on", description: "开启过滤" },
  { command: "filter_off", description: "关闭过滤" },
  { command: "silent_ban_on", description: "开启静默封禁" },
  { command: "silent_ban_off", description: "关闭静默封禁" },
  { command: "antispam", description: "反广告拦截强度🛡️" },
  { command: "banned", description: "封禁名单+ID/用户名查看详情" },
  { command: "spam_set", description: "设置刷屏禁言规则" },
  { command: "spam_reset", description: "清空计数/解除禁言" },
  { command: "spam_on", description: "开启刷屏禁言" },
  { command: "spam_off", description: "关闭刷屏禁言" },
  { command: "help", description: "查看所有指令" },
  { command: "ping", description: "检查状态" },
  { command: "setmenu", description: "刷新菜单" }
];

const ADMIN_COMMAND_NAMES = new Set([
  "/source", "/blocked",
  ...ADMIN_COMMANDS.map(item => "/" + item.command),
  // 已移除/合并的旧管理命令，私聊侧同样拦截，不转发给管理员。
  "/autoban", "/autoban_set", "/autoban_reset", "/autoban_on", "/autoban_off", "/spam"
]);

// 命令菜单版本号：改动 USER_COMMANDS / ADMIN_COMMANDS 后改这个值，
// Worker 下次冷启动时自动重新注册菜单，不用手动跑 /setmenu。
const MENU_VERSION = "contact-sources-v9";

const GROUP_COMMANDS = ADMIN_COMMANDS.filter(c => ["ban","unban"].includes(c.command));
const PRIVATE_COMMANDS = [...USER_COMMANDS, {command:"source",description:"配置用户来源链接"}, {command:"settings",description:"欢迎语、转发回执与管理工具"},
  ...ADMIN_COMMANDS.filter(c => !GROUP_COMMANDS.includes(c))];
const WELCOME = {
  zh:"👋 欢迎联系！请直接发送你的问题，我们会尽快回复。",
  "zh-hant":"👋 歡迎聯絡！請直接傳送你的問題，我們會盡快回覆。",
  en:"👋 Welcome! Send your question here and we’ll reply as soon as possible.",
  ja:"👋 ようこそ！ご質問をお送りください。できるだけ早く返信します。",
  ko:"👋 환영합니다! 문의를 남겨 주시면 최대한 빨리 답변드리겠습니다.",
  ru:"👋 Добро пожаловать! Напишите свой вопрос, и мы ответим как можно скорее.",
  es:"👋 ¡Hola! Envíanos tu consulta y te responderemos lo antes posible.",
  fr:"👋 Bienvenue ! Envoyez votre question, nous vous répondrons dès que possible.",
  de:"👋 Willkommen! Schreib uns deine Frage. Wir antworten so bald wie möglich.",
  pt:"👋 Olá! Envie sua pergunta e responderemos assim que possível.",
  ar:"👋 مرحبًا! أرسل سؤالك وسنرد عليك في أقرب وقت.",
  vi:"👋 Xin chào! Hãy gửi câu hỏi, chúng tôi sẽ phản hồi sớm nhất có thể."
};
function locale(code) {
  return String(code || "").toLowerCase().replaceAll("_","-");
}
function localeKeys(code) {
  const tag = locale(code);
  return [...new Set([tag, /^zh-(tw|hk|mo|hant)\b/.test(tag) ? "zh-hant" : "", tag.split("-")[0]].filter(Boolean))];
}
function languageLabel(user) {
  const code = user.language_code;
  if (!code) return "未提供";
  try { return new Intl.DisplayNames(["zh"],{type:"language"}).of(code) + " (" + code + ")"; }
  catch { return code; }
}
async function greeting(env, code) {
  return template(env,"welcome",code);
}

// Telegram locale → strings shared by welcome, moderation and verification.
const UI = {
  "zh": ["滑动验证","答题验证","首次联系请任选一种方式完成验证。","消息已转发，管理员会尽快回复。","验证通过，现在可以直接发送消息了。","你已被封禁，消息不会转发。如有误，可提交一次解封申请。","申请解封","请先完成滑动验证，再提交解封说明。","请发送一条文字说明申诉原因。","申请已提交，请等待管理员审核。","申请未通过，封禁仍然有效。","已解除封禁，现在可以发送消息了。","答案不正确，请重试。","请在 1 分钟后重试。","题目已过期，请重新验证。","仍有留言待转发，请稍后再试。","已验证。"],
  "zh-hant": ["滑動驗證","答題驗證","首次聯絡請選擇一種方式完成驗證。","訊息已轉發，管理員會盡快回覆。","驗證成功，現在可以傳送訊息了。","你已被封鎖，訊息不會轉發。如有誤，可申訴一次。","申請解封","請先完成滑動驗證。","請傳送一則文字說明申訴原因。","申請已提交，請等待審核。","申請未通過，仍然封鎖。","已解除封鎖。","答案不正確，請重試。","請在 1 分鐘後重試。","題目已過期，請重新驗證。","仍有訊息待轉發，請稍後再試。","已驗證。"],
  "en": ["Slide","Math quiz","Choose a verification method to start chatting.","Message forwarded. We’ll reply as soon as possible.","Verified! You can send messages now.","You’re blocked. Messages won’t be forwarded. You can appeal once.","Appeal ban","Complete the slider to appeal.","Send your reason in one text message.","Appeal submitted. Please wait for review.","Appeal declined. The ban remains in place.","Ban lifted. You can send messages now.","Incorrect. Try again.","Try again in one minute.","Expired. Please verify again.","Some messages are still pending. Try again later.","Verified."],
  "ja": ["スライド認証","計算問題","認証方法を選んでください。","転送しました。返信をお待ちください。","認証完了。メッセージを送信できます。","ブロックされているため転送できません。異議申し立ては一度だけ可能です。","解除を申請","スライド認証を完了してください。","理由を一通のメッセージで送ってください。","申請を受け付けました。審査をお待ちください。","申請は却下されました。","ブロックを解除しました。","不正解です。もう一度お試しください。","1分後にお試しください。","期限切れです。再認証してください。","未転送のメッセージがあります。後ほどお試しください。","認証済みです。"],
  "ko": ["슬라이드 인증","수학 퀴즈","인증 방법을 선택하세요.","메시지를 전달했습니다. 곧 답변드리겠습니다.","인증 완료! 이제 메시지를 보낼 수 있습니다.","차단되어 메시지가 전달되지 않습니다. 한 번 이의 신청할 수 있습니다.","차단 해제 요청","슬라이드 인증을 완료하세요.","이의 신청 사유를 한 메시지로 보내세요.","신청이 접수되었습니다. 검토를 기다려 주세요.","신청이 거절되었습니다.","차단이 해제되었습니다.","틀렸습니다. 다시 시도하세요.","1분 후 다시 시도하세요.","만료되었습니다. 다시 인증하세요.","전달 대기 중입니다. 나중에 다시 시도하세요.","인증되었습니다."],
  "ru": ["Слайдер","Пример","Выберите способ проверки.","Сообщение передано. Скоро ответим.","Проверка пройдена. Теперь можно писать.","Вы заблокированы. Сообщения не передаются. Доступна одна апелляция.","Обжаловать","Пройдите проверку ползунком.","Напишите причину одним сообщением.","Заявка отправлена. Дождитесь решения.","Заявка отклонена. Блокировка сохранена.","Блокировка снята.","Неверно. Попробуйте снова.","Повторите через минуту.","Время истекло. Пройдите проверку снова.","Не все сообщения переданы. Повторите позже.","Проверено."],
  "es": ["Deslizar","Cálculo","Elige cómo verificarte.","Mensaje enviado. Te responderemos pronto.","Verificación completada. Ya puedes escribir.","Estás bloqueado. Tus mensajes no se enviarán. Puedes apelar una vez.","Apelar","Completa la verificación deslizante.","Explica el motivo en un mensaje.","Solicitud enviada. Espera la revisión.","Solicitud rechazada. El bloqueo sigue vigente.","Bloqueo eliminado.","Incorrecto. Inténtalo de nuevo.","Espera un minuto.","Ha caducado. Verifícate de nuevo.","Quedan mensajes pendientes. Inténtalo más tarde.","Verificación completada."],
  "fr": ["Glisser","Calcul","Choisissez une méthode de vérification.","Message transmis. Nous répondrons rapidement.","Vérification réussie. Vous pouvez écrire.","Vous êtes bloqué. Vos messages ne seront pas transmis. Un seul recours est possible.","Contester","Validez le curseur pour continuer.","Expliquez votre demande en un message.","Demande envoyée. Veuillez patienter.","Demande refusée. Le blocage reste actif.","Blocage levé.","Réponse incorrecte. Réessayez.","Réessayez dans une minute.","Délai dépassé. Recommencez la vérification.","Messages en attente. Réessayez plus tard.","Vérification réussie."],
  "de": ["Schieberegler","Rechenaufgabe","Wähle eine Prüfmethode.","Nachricht weitergeleitet. Wir antworten bald.","Bestätigt! Du kannst jetzt schreiben.","Du bist gesperrt. Nachrichten werden nicht weitergeleitet. Ein Einspruch ist möglich.","Einspruch","Bestätige zuerst mit dem Schieberegler.","Sende die Begründung in einer Nachricht.","Einspruch eingereicht. Bitte warte.","Einspruch abgelehnt. Die Sperre bleibt.","Sperre aufgehoben.","Falsch. Versuche es erneut.","Versuche es in einer Minute erneut.","Abgelaufen. Bitte erneut bestätigen.","Nachrichten ausstehend. Versuche es später erneut.","Bestätigt."],
  "pt": ["Deslizar","Cálculo","Escolha como se verificar.","Mensagem encaminhada. Responderemos em breve.","Verificação concluída. Já pode enviar mensagens.","Você está bloqueado. Suas mensagens não serão enviadas. Pode recorrer uma vez.","Recorrer","Complete a verificação deslizante.","Envie o motivo em uma mensagem.","Pedido enviado. Aguarde a análise.","Pedido recusado. O bloqueio continua.","Bloqueio removido.","Incorreto. Tente novamente.","Tente novamente em um minuto.","Expirou. Verifique novamente.","Há mensagens pendentes. Tente mais tarde.","Verificação concluída."],
  "ar": ["التمرير","مسألة حسابية","اختر طريقة التحقق.","تم تحويل رسالتك. سنرد قريبًا.","تم التحقق. يمكنك الآن إرسال الرسائل.","تم حظرك ولن تُحوّل رسائلك. يمكنك الاعتراض مرة واحدة.","طلب رفع الحظر","أكمل التحقق بالتمرير أولًا.","أرسل سبب الاعتراض في رسالة واحدة.","تم تقديم الطلب. يرجى انتظار المراجعة.","رُفض الطلب وما زال الحظر قائمًا.","تم رفع الحظر.","إجابة خاطئة. حاول مجددًا.","حاول بعد دقيقة.","انتهت المهلة. تحقق مرة أخرى.","بعض الرسائل معلقة. حاول لاحقًا.","تم التحقق."],
  "vi": ["Kéo thanh trượt","Tính toán","Chọn cách xác minh.","Đã chuyển tin nhắn. Chúng tôi sẽ sớm trả lời.","Đã xác minh. Bạn có thể nhắn tin.","Bạn đã bị chặn. Tin nhắn sẽ không được chuyển. Bạn có thể khiếu nại một lần.","Xin bỏ chặn","Hoàn thành xác minh bằng thanh trượt.","Gửi lý do trong một tin nhắn.","Đã gửi yêu cầu. Vui lòng chờ xét duyệt.","Yêu cầu bị từ chối. Bạn vẫn bị chặn.","Đã bỏ chặn.","Chưa đúng. Hãy thử lại.","Thử lại sau một phút.","Đã hết hạn. Hãy xác minh lại.","Tin nhắn đang chờ chuyển. Hãy thử lại sau.","Đã xác minh."]
};
const FIELDS = "slide quiz verify ack verified blocked appeal challenge explain pending rejected approved wrong wait expired retry done".split(" ");
const RETURNING = {
  zh:"👋 欢迎回来！你已通过验证，可以直接发送消息。","zh-hant":"👋 歡迎回來！你已通過驗證，可以直接傳送訊息。",
  en:"👋 Welcome back! You’re verified and can send messages directly.",
  ja:"👋 おかえりなさい！認証済みです。そのままメッセージをお送りください。",
  ko:"👋 다시 오신 것을 환영합니다! 인증이 완료되어 바로 메시지를 보낼 수 있습니다.",
  ru:"👋 С возвращением! Вы уже прошли проверку и можете сразу написать.",
  es:"👋 ¡Hola de nuevo! Ya puedes enviar mensajes sin verificarte otra vez.",
  fr:"👋 Bon retour ! Vous pouvez écrire sans nouvelle vérification.",
  de:"👋 Willkommen zurück! Du bist bereits bestätigt und kannst direkt schreiben.",
  pt:"👋 Que bom ter você de volta! Pode enviar mensagens sem nova verificação.",
  ar:"👋 أهلًا بعودتك! تم التحقق من حسابك ويمكنك إرسال الرسائل مباشرة.",
  vi:"👋 Chào mừng bạn quay lại! Bạn đã xác minh và có thể nhắn tin ngay."
};
const LABEL = {returning:"已验证欢迎语",welcome:"首次欢迎语",ack:"转发回执",verified:"验证成功",blocked:"封禁回执",verify:"验证提示"};
const LANGUAGE_NAMES = ["简体中文","繁體中文","English","日本語","한국어","Русский","Español","Français","Deutsch","Português","العربية","Tiếng Việt"];
function uiLanguage(code) {
  return localeKeys(code).find(k=>Object.hasOwn(UI,k)) || "en";
}
function tr(code,key) {
  return UI[uiLanguage(code)][FIELDS.indexOf(key)];
}
async function template(env,kind,code,editing=false,sid=null) {
  const legacy = kind==="ack" ? JSON.parse(await hotGet(env,"receipt") || "null") : null;
  if (legacy?.off && !editing) return legacy;
  const keys = localeKeys(code || "en");
  // Simplified and traditional Chinese have independent built-in templates.
  if (keys.includes("zh-hant") && keys.includes("zh")) keys.splice(keys.indexOf("zh"),1);
  if(sid) for(const k of keys){
    const custom=await hotGet(env,"src:"+sid+":"+kind+":"+k);
    if(custom) return JSON.parse(custom);
  }
  for (const k of keys) {
    const raw=await hotGet(env,kind+":"+k);
    if (raw) return JSON.parse(raw);
  }
  if (legacy?.text && keys.includes("zh") && !keys.includes("zh-hant")) return legacy;
  const language = uiLanguage(code);
  if (kind==="welcome") return {text:WELCOME[language]};
  return {text:kind==="returning" ? RETURNING[language] : tr(language,kind),builtin:true};
}
async function richCall(method,body,env) {
  try { return await tg(method,body,env); }
  catch(e) {
    if (/message is not modified/i.test(e.message)) return true;
    const key = body.caption !== undefined ? "caption_entities" : "entities";
    if (!body[key]?.length || !/entit|emoji|pars/i.test(e.message)) throw e;
    const clean = {...body,[key]:body[key].filter(x=>x.type!=="custom_emoji")};
    return tg(method,clean,env);
  }
}
async function sendRich(env,id,item,reply_markup) {
  if (item.off) return;
  const {builtin,...rest} = item;
  const body = {chat_id:Number(id),...rest,reply_markup};
  if (!item.photo) return richCall("sendMessage",body,env);
  try { return await richCall("sendPhoto",body,env); }
  catch(e) {
    if (!/photo|file|media/i.test(e.message)) throw e;
    return richCall("sendMessage",{chat_id:Number(id),text:item.caption || WELCOME.en,entities:item.caption_entities,reply_markup},env);
  }
}
async function deliverGreeting(env,id,code) {
  return sendRich(env,id,await greeting(env,code));
}
const EMBED_BUTTONS_KEY = "experimental:embedded_buttons";

function buttonMessage(item, markup) {
  const blocks = [];
  if (item.photo) blocks.push({type:"photo",photo:{type:"photo",media:item.photo}});
  const content = item.photo ? item.caption : item.text;
  const entities = (item.photo ? item.caption_entities : item.entities) || [];
  const parts = [];
  let cursor = 0;
  for (const entity of entities) {
    const {offset,length,type} = entity;
    if (offset < cursor || offset + length > content.length) return null;
    if (offset > cursor) parts.push(content.slice(cursor,offset));
    const text = content.slice(offset,offset+length);
    if (type==="custom_emoji") parts.push({type,custom_emoji_id:entity.custom_emoji_id,alternative_text:text});
    else if (["bold","italic","underline","strikethrough","spoiler"].includes(type)) parts.push({type,text});
    else if (type==="text_link") parts.push({type:"url",text,url:entity.url});
    else if (["mention","hashtag","bot_command","url","email","phone_number"].includes(type)) parts.push(text);
    else return null;
    cursor = offset+length;
  }
  if (content) {
    if (cursor<content.length) parts.push(content.slice(cursor));
    blocks.push({type:"paragraph",text:parts.length===1 ? parts[0] : parts});
  }
  for (const buttons of markup.inline_keyboard) {
    blocks.push({type:"buttons",align:"center",buttons});
  }
  return {blocks};
}

async function sendActionCard(env,id,item,markup,mid=null) {
  const base={chat_id:Number(id)};
  if (mid) base.message_id=mid;
  if (markup.inline_keyboard.length && await hotGet(env,EMBED_BUTTONS_KEY)==="1") {
    const rich_message=buttonMessage(item,markup);
    if (rich_message) {
      try {
        return await tg(mid?"editMessageText":"sendRichMessage",{...base,rich_message},env);
      } catch(e) {
        if (/not modified/i.test(e.message)) return true;
        if (![400,404].includes(e.telegramStatus) || /not found|can't be edited/i.test(e.message) && mid) throw e;
      }
    }
  }
  if (mid) return richCall("editMessageText",{...base,text:item.text,entities:item.entities,reply_markup:markup},env);
  return sendRich(env,id,item,markup);
}

function verificationButtons(code) {
  return {inline_keyboard:[[
    ...(selfOrigin ? [{text:"🧩 "+tr(code,"slide"),web_app:{url:selfOrigin+"/verify?lang="+uiLanguage(code)}}] : []),
    {text:"🧮 "+tr(code,"quiz"),callback_data:"vnet"}
  ]]};
}
async function showVerified(env,id,code,original) {
  const item = await template(env,"verified",code,false,await sourceId(env,id));
  if (original?.message_id) {
    const base = {chat_id:Number(id),message_id:original.message_id,reply_markup:{inline_keyboard:[]}};
    try {
      if (original.photo) return await richCall("editMessageCaption",{...base,caption:item.text,caption_entities:item.entities},env);
      return await richCall("editMessageText",{...base,text:item.text,entities:item.entities},env);
    } catch(e) {
      if (!/not found|can't be edited|can not be edited|too long/i.test(e.message)) throw e;
    }
  }
  return sendRich(env,id,item);
}
async function receiptSeconds(env) {
  const raw = await hotGet(env,"ack_seconds");
  if (raw == null) return null;
  const seconds = Number(raw);
  return Number.isInteger(seconds) && seconds>=0 && seconds<=25 ? seconds : null;
}
async function sendReceipt(env,id,code,first=false,ctx) {
  const item = await template(env,"ack",code,false,await sourceId(env,id));
  if (item.off || (item.builtin && !first)) return;
  const sent = await sendRich(env,id,item);
  const seconds = await receiptSeconds(env) ?? (item.builtin ? 5 : 0);
  if (seconds && sent?.message_id && ctx?.waitUntil) {
    ctx.waitUntil(new Promise(r=>setTimeout(r,seconds*1000)).then(()=>tg("deleteMessage",{
      chat_id:Number(id),message_id:sent.message_id
    },env)).catch(()=>{}));
  }
}
const SOURCE_RE=/^[A-Za-z0-9_-]{1,64}$/;
async function sourceLabel(env,id) {
  const tag=await hotGet(env,cardKey(env,id,"source"));
  if (!tag || tag==="!") return "未携带来源参数";
  const label=await hotGet(env,"source_label:"+tag);
  return label ? label+" ("+tag+")" : tag;
}

async function rememberSource(env,message,existing=false) {
  const payload=message.text?.trim().match(/^\/start(?:@\w+)?\s+([a-zA-Z0-9_-]{1,64})$/)?.[1];
  // A bare first /start is a permanent organic attribution too.
  const first=existing ? "!" : payload || "!";
  const key=cardKey(env,message.from.id,"source");
  if (await d1Available(env)) {
    const result=await env.BOT_DB.prepare("INSERT OR IGNORE INTO hot_kv (key,value,expires_at) VALUES (?,?,NULL)").bind(key,first).run();
    return !!result.meta.changes;
  }
  if (!await hotGet(env,key)) return hotPut(env,key,first);
}

async function sourceId(env,id) {
  const tag=await hotGet(env,cardKey(env,id,"source"));
  return tag && tag!=="!" && await hotGet(env,"source_id:"+tag);
}
async function exempt(env,id) {
  const sid=await sourceId(env,id);
  return !!sid && await hotGet(env,"src:"+sid+":skip")==="1" &&
    !await hotGet(env,cardKey(env,id,"generation"));
}
async function canChat(id,env,state=null) {
  return await isVerified(id,env,state) || await exempt(env,id);
}
async function canSync(id,env) {
  const state=await loadUserState(env,id);
  return await canChat(id,env,state) && !await isBanned(id,env,state) &&
    !await isTopicClosed(id,env,state) && !await isMuted(id,env,state);
}
async function sourceTag(env,sid) {
  if (!/^[a-f0-9]{12}$/.test(sid)) return null;
  const tag=await hotGet(env,"source_tag:"+sid);
  return tag && await hotGet(env,"source_id:"+tag)===sid ? tag : null;
}
const sourceKinds=["welcome","returning","verify","verified","ack","blocked"];
function sourceRoute(sid,route) {
  if (route==="settings") return "source !"+sid;
  const [kind,...rest]=route.split(" ");
  return ["s",sid,sourceKinds.indexOf(kind),...rest].join(" ");
}
async function sourceSettings(env,say,arg,owner) {
  let [tag,...words]=arg.trim().split(/\s+/);
  let action="",sid;
  const back=settingsBack(null,"source");
  const expired=()=>say("来源已删除或页面已过期。",back);
  if (!tag || tag==="#") {
    const page=Math.max(0,parseInt(words[0],10)||0);
    const {results}=await env.BOT_DB.prepare(
      "SELECT rowid AS rid,key,value FROM hot_kv WHERE key GLOB 'source_label:*' ORDER BY key LIMIT 9 OFFSET ?"
    ).bind(page*8).all();
    const rows=results.slice(0,8).map(r=>[settingButton(r.key.slice(13)+" · "+r.value,"source @"+r.rid)]);
    const pages=[];
    if(page) pages.push(settingButton("上一页","source # "+(page-1)));
    if(results.length>8) pages.push(settingButton("下一页","source # "+(page+1)));
    if(pages.length) rows.push(pages);
    rows.push([settingButton("＋ 添加来源","source +")]);
    return say("🔗 用户来源\n\n仅首次 /start 匹配，未带参数也会锁定。点击来源可修改卡片文本、验证和多语言应答语。\n也可发送 /source bio 账号简介",settingsBack({inline_keyboard:rows}));
  }
  const input=async(target,body,parent)=>{
    const sent=await say(body,settingsBack(null,parent));
    if (!await hotPut(env,"settings_input:"+owner,JSON.stringify({target,card:sent.message_id}),600))
      return say("保存编辑状态失败，请重试。",back);
  };
  if(tag==="+") return input("newSource","请在 10 分钟内发送参数和卡片文本，例如\nbio 账号简介","source");
  if(/^@\d+$/.test(tag)){
    const row=await env.BOT_DB.prepare("SELECT key FROM hot_kv WHERE rowid=? AND key GLOB 'source_label:*'").bind(Number(tag.slice(1))).first();
    if(!row) return expired();
    tag=row.key.slice(13);
  } else if(tag.startsWith("!")){
    sid=tag.slice(1);
    tag=await sourceTag(env,sid);
    if(!tag) return expired();
    action=words.shift();
    words=[];
  }
  const label=words.join(" ");
  if(!SOURCE_RE.test(tag)||label.length>64)
    return say("参数限 1–64 位英文字母、数字、下划线和短横线。卡片文本最多 64 字。",back);
  const key="source_label:"+tag;
  sid=sid || await hotGet(env,"source_id:"+tag);
  if(action==="delete" || label==="reset"){
    const queries=[env.BOT_DB.prepare("DELETE FROM hot_kv WHERE key IN (?,?)").bind(key,"source_id:"+tag)];
    if(sid) queries.push(env.BOT_DB.prepare("DELETE FROM hot_kv WHERE key=? OR key GLOB ?").bind("source_tag:"+sid,"src:"+sid+":*"));
    await env.BOT_DB.batch(queries);
    return say("已删除来源设置。历史来源参数保留，未验证用户需验证。",back);
  }
  const name=label || await hotGet(env,key) || tag;
  if(!sid){
    sid=crypto.randomUUID().replaceAll("-","").slice(0,12);
    if(!await hotPut(env,"source_tag:"+sid,tag) || !await hotPut(env,"source_id:"+tag,sid)) return say("保存失败。",back);
  }
  if(!action && !await hotPut(env,key,name)) return say("保存失败。",back);
  const base="source !"+sid;
  const btn=(text,a)=>settingButton(text,base+" "+a);
  if(action==="rename") return input("rename:"+sid,"当前卡片文本\n"+name+"\n\n请在 10 分钟内发送新文本，最多 64 字。",base);
  if(action==="confirm" || action==="warn"){
    const del=action==="confirm";
    return say(tag+" · "+(del?"删除此来源的文本、验证设置和全部语言应答语？":"任何获得该链接的人都可能免验证，包括已记录此来源的用户。被删除后重新联系的用户仍须验证。确认关闭验证？"),
      settingsBack({inline_keyboard:[[btn(del?"确认删除":"确认免验证",del?"delete":"skip")]]},base));
  }
  const skipKey="src:"+sid+":skip";
  if(["skip","require"].includes(action) && !await hotPut(env,skipKey,action==="skip"?"1":"0")) return say("保存失败。",back);
  const skip=await hotGet(env,skipKey)==="1";
  const bot=await tg("getMe",{},env);
  const rows=[[btn("修改卡片文本","rename"),btn(skip?"开启验证":"关闭验证",skip?"require":"warn")]];
  const buttons=sourceKinds.map(k=>settingButton(LABEL[k],sourceRoute(sid,k)));
  while(buttons.length) rows.push(buttons.splice(0,2));
  rows.push([btn("删除来源","confirm")]);
  return say("🔗 "+name+"\nhttps://t.me/"+bot.username+"?start="+tag+"\n\n"+(skip?"免验证 · 首次进入显示首次欢迎语":"需要验证")+
    "\n未自定义的语言沿用全局设置。回执开关、删除时间和验证提示开关全局共用。",settingsBack({inline_keyboard:rows},"source"));
}

async function appealCard(env,id,code,step,msg=null) {
  const key=cardKey(env,id,"appeal");
  const last=JSON.parse(await hotGet(env,key)||"null");
  const language=code || last?.language || (await getProfile(env,id))?.language || "en";
  const receipt = step==="blocked" ? await template(env,"blocked",language,false,await sourceId(env,id)) : null;
  const text = receipt?.text || tr(language,step);
  const entities = receipt?.entities || [];
  const markup={inline_keyboard:[]};
  if (step==="blocked") markup.inline_keyboard.push([{text:"📝 "+tr(language,"appeal"),callback_data:"appeal:start"}]);
  if (step==="challenge" && selfOrigin) markup.inline_keyboard.push([{text:"🧩 "+tr(language,"slide"),web_app:{url:selfOrigin+"/verify?appeal=1&lang="+uiLanguage(language)}}]);
  const mid=msg?.message_id || last?.mid;
  if (mid) {
    try {
      await sendActionCard(env,id,{text,entities},markup,mid);
      await hotPut(env,key,JSON.stringify({mid,language,step}));
      return;
    } catch(e) {
      if (/not modified/i.test(e.message)) return;
      if (!/not found|can't be edited|no text|cannot be edited/i.test(e.message)) throw e;
    }
  }
  const sent=await sendActionCard(env,id,{text,entities},markup);
  if (sent?.message_id) await hotPut(env,key,JSON.stringify({mid:sent.message_id,language,step}));
}

async function notifyBan(env,id,code) {
  const appeal=await getAppeal(String(id),env);
  const flow=await getAppealState(env,String(id));
  const step=["pending","rejected"].includes(appeal?.status) ? appeal.status :
    flow==="await_text" ? "explain" : flow==="await_slider" ? "challenge" : "blocked";
  return appealCard(env,id,code,step);
}

function topicTitle(user) {
  return Array.from(user.username ? user.username :
    [user.first_name,user.last_name].filter(Boolean).join(" ").trim() || user.display || "访客").slice(0,120).join("");
}

function cardKey(env,id,key) {
  return "card:"+routingScope(env)+":"+id+":"+key;
}

async function cardButtons(env,id,thread,banned=null) {
  const markup=profileButton(id);
  const generation=await hotGet(env,cardKey(env,id,"generation")) || "0";
  const callback=(label,action)=>({text:label,callback_data:"card:"+action+":"+id+":"+generation});
  const blocked=banned ?? await isBanned(id,env);
  const link=thread ? {text:"💬 查看聊天",url:"https://t.me/c/"+String(adminChatId(env)).replace(/^-100/,"")+"/"+thread}
    : callback("💬 查看聊天","chat");
  markup.inline_keyboard.push([blocked ? callback("解除封禁","unban") : callback("🚫 封禁","ban"),link],
    [callback("删除该用户","remove")]);
  return markup;
}

async function rememberCard(env,id,sent) {
  if (sent?.message_id) await hotPut(env,cardKey(env,id,"main"),String(sent.message_id));
}

async function refreshCards(env,id,state,deleted=false) {
  const thread=state?.topicThreadId;
  const markup=deleted ? {inline_keyboard:[]} : await cardButtons(env,id,thread,state?.banned);
  for (const name of ["main","pending"]) {
    const key=cardKey(env,id,name);
    const mid=Number(await hotGet(env,key));
    if (!mid) continue;
    try {
      const base={chat_id:adminChatId(env),message_id:mid,reply_markup:markup};
      if (deleted || (name==="pending" && state?.verified && thread && !state.banned)) {
        await tg("editMessageText",{...base,text:(deleted?"用户已删除，下次联系需要重新验证。":"✅ 已通过验证，已转入专属话题。")+"\n用户 ID："+id},env);
      } else await tg("editMessageReplyMarkup",base,env);
    } catch {}
    if (deleted || (name==="pending" && thread && state?.verified && !state.banned)) await hotDelete(env,key);
  }
}

async function spamTopic(env) {
  const key="spam_forum:"+routingScope(env);
  const existing=Number(await hotGet(env,key));
  if (existing) return existing;
  if (!await d1Available(env)) throw new Error("D1 unavailable");
  const lock=key+":creating";
  const now=Date.now();
  const result=await env.BOT_DB.prepare(
    "INSERT INTO hot_kv (key,value,expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at WHERE hot_kv.expires_at <= ?"
  ).bind(lock,"1",now+20000,now).run();
  if (!result.meta.changes) {
    for(let i=0;i<20;i++){
      await new Promise(r=>setTimeout(r,250));
      const found=Number(await hotGet(env,key));
      if(found) return found;
    }
    throw new Error("Spam topic creation pending");
  }
  try {
    const fresh=Number(await hotGet(env,key));
    if(fresh) return fresh;
    const topic=await tg("createForumTopic",{chat_id:adminChatId(env),name:"垃圾消息"},env);
    if (!await hotPut(env,key,String(topic.message_thread_id))) throw new Error("Spam topic storage failed");
    return Number(topic.message_thread_id);
  } finally { await hotDelete(env,lock); }
}

async function logIntercept(message,env,reason,pending=false) {
  const id=String(message.from.id);
  const key=cardKey(env,id,"pending");
  const chat_id=adminChatId(env);
  try {
    const send=async thread=>{
      let mid=Number(await hotGet(env,key));
      const body={chat_id,message_thread_id:thread,disable_notification:pending};
      if (!mid || !pending) {
        const state=await loadUserState(env,id);
        const info=[pending?"⏳ 尚未通过验证":"🛑 已拦截 · "+reason,
          "昵称："+displayName(message.from),"用户名："+usernameText(message.from),
          "用户 ID："+id,"用户语言："+languageLabel(message.from),"用户来源："+await sourceLabel(env,id)].join("\n");
        const card=await tg("sendMessage",{...body,text:info,reply_markup:await cardButtons(env,id,state?.topicThreadId,state?.banned)},env);
        mid=card.message_id;
        if (pending || !state?.topicThreadId) await hotPut(env,key,String(mid));
      }
      if (!pending && message.message_id && !/^\/start(?:@\w+)?(?:\s|$)/i.test(message.text || "")) {
        const reply_parameters={message_id:mid,allow_sending_without_reply:true};
        try {
          await tg("copyMessage",{...body,from_chat_id:message.chat.id,message_id:message.message_id,reply_parameters},env);
        } catch {
          await tg("sendMessage",{...body,reply_parameters,text:message.text || message.caption || "原消息无法复制"},env);
        }
      }
    };
    const thread=await spamTopic(env);
    try { await send(thread); }
    catch(e) {
      if (isMissingTopicError(e)) {
        await hotDelete(env,"spam_forum:"+routingScope(env));
        await hotDelete(env,key);
        await send(await spamTopic(env));
      } else if (isTopicClosedError(e)) {
        await tg("reopenForumTopic",{chat_id,message_thread_id:thread},env);
        await send(thread);
      } else throw e;
    }
  } catch(e) { console.warn("Spam topic unavailable",e.message); }
}

async function resetContact(env,id,state) {
  const nonce=await hotGet(env,"vchal_user:"+id);
  for(const k of ["source","appeal","title"]) await hotDelete(env,cardKey(env,id,k));
  await deleteVerifyPrompts(id,env);
  await unbanUser(id,env,state);
  await clearSpamState(id,env,state);
  const profile=await getProfile(env,id,state);
  const keys=["verified:","profile:","user_topic:","aswhite:","appeal_state:"].map(p=>p+id);
  if (profile?.username && await env.BOT_DATA.get("username:"+profile.username.toLowerCase())===id)
    keys.push("username:"+profile.username.toLowerCase());
  const thread=state?.topicThreadId;
  if (thread) {
    if (!await hotPut(env,cardKey(env,id,"previous_topic"),String(thread))) throw new Error("Failed to preserve previous topic");
    await hotDelete(env,"bound_topic:"+routingScope(env)+":"+thread);
    keys.push("topic_user:"+thread);
  }
  for (const key of keys) await env.BOT_DATA.delete(key);
  for (const prefix of ["vprompt:","vquiz:","vchal_user:","vfail:","vcool:","await_first:","aswarn:","vhold:"+routingScope(env)+":"])
    await hotDelete(env,prefix+id);
  if (nonce) await hotDelete(env,"vchal:"+nonce);
  if (!await updateUserState(env,id,{verified:false,profile:null,username:"",topicThreadId:null,topicClosed:false,banned:false,aswhite:false,kvBackfilled:true},state))
    throw new Error("User reset failed");
  await hotPut(env,cardKey(env,id,"generation"),Date.now().toString(36));
  await refreshCards(env,id,state,true);
}

async function contactAction(query,env,answer) {
  const [,action,id,gen]=query.data.split(":");
  const msg=query.message;
  if (msg?.chat?.id!==adminChatId(env) || !isOwner(query.from.id,env) || !/^[1-9]\d*$/.test(id))
    return answer("仅限机器人所有者操作。");
  if (gen!==(await hotGet(env,cardKey(env,id,"generation")) || "0"))
    return answer("这张卡片已失效。");
  const state=await loadUserState(env,id);
  const base={chat_id:msg.chat.id,message_id:msg.message_id};
  const edit=reply_markup=>tg("editMessageReplyMarkup",{...base,reply_markup},env);
  if (action==="chat") {
    if (!state?.topicThreadId) return answer("用户通过验证后才会创建聊天话题。");
    await edit(await cardButtons(env,id,state.topicThreadId,state.banned));
    return answer("请再次点击查看聊天。");
  }
  if (action==="remove") {
    if (!await hotPut(env,cardKey(env,id,"confirm:"+msg.message_id),"1",300)) return answer("请重试。");
    await answer();
    return edit({inline_keyboard:[[
      {text:"确认删除并重置验证",callback_data:"card:delete:"+id+":"+gen},
      {text:"取消",callback_data:"card:cancel:"+id+":"+gen}
    ]]});
  }
  if (action==="delete") {
    if (!await hotGet(env,cardKey(env,id,"confirm:"+msg.message_id))) return answer("确认已过期，请重试。");
    await resetContact(env,id,state);
    await answer("用户已删除，下次联系需要重新验证。");
    return tg("editMessageText",{...base,text:"用户已删除，下次联系需要重新验证。\n用户 ID："+id,reply_markup:{inline_keyboard:[]}},env).catch(()=>{});
  }
  if (action==="cancel") await hotDelete(env,cardKey(env,id,"confirm:"+msg.message_id));
  if (action==="ban") {
    await banUser(id,{reason:"所有者在用户卡片封禁",source:"manual"},env,state);
    await notifyBan(env,id,state?.profile?.language).catch(()=>{});
  } else if (action==="unban") await unbanUser(id,env,state);
  else if (action!=="cancel") return answer();
  await refreshCards(env,id,state).catch(()=>{});
  await answer(action==="ban"?"已封禁":action==="unban"?"已解封":"已取消");
  await edit(await cardButtons(env,id,state?.topicThreadId,action==="ban" || (action==="cancel" && state?.banned))).catch(()=>{});
}

async function pendingContact(message,env,state) {
  const saved = await saveProfile(message.from,env,state);
  if (saved.isNew) await hotPut(env,"await_first:"+message.from.id,"1");
  await logIntercept(message,env,"待验证",true);
}

async function renameTopic(env,id,thread,user) {
  const key=cardKey(env,id,"title");
  const name=topicTitle(user);
  if (await hotGet(env,key)===name) return;
  try { await tg("editForumTopic",{chat_id:adminChatId(env),message_thread_id:thread,name},env); }
  catch(e) { if (!/not modified|NOT_MODIFIED/i.test(e.message)) return; }
  await hotPut(env,key,name);
}

const PANEL = [
  [{text:"👋 首次欢迎语",callback_data:"cfg:welcome"},{text:"👋 已验证欢迎语",callback_data:"cfg:returning"}],
  [{text:"🧩 验证提示",callback_data:"cfg:verify"},{text:"💬 转发回执",callback_data:"cfg:ack"}],
  [{text:"✅ 验证成功",callback_data:"cfg:verified"},{text:"🚫 封禁回执",callback_data:"cfg:blocked"}],
  [{text:"📊 统计",callback_data:"cfg:stats"},{text:"🛡 反广告",callback_data:"cfg:antispam"}],
  [{text:"屏蔽词",callback_data:"cfg:words"},{text:"封禁名单",callback_data:"cfg:banned"}],
  [settingButton("🔗 用户来源","source"),settingButton("🧪 实验功能","experiments")],
  [{text:"全部管理命令",callback_data:"cfg:help"}]
];
function settingButton(text, route) {
  return { text, callback_data: "cfg:" + route };
}
function settingsBack(markup, parent = "settings") {
  return {inline_keyboard: [
    ...(markup?.inline_keyboard || []),
    [settingButton("‹ 返回上一级", parent)]
  ]};
}
function previewKey(id, card) {
  return "settings_preview:"+id+":"+card;
}

async function removePreview(env, id, card) {
  if (!card) return;
  const key = previewKey(id,card);
  const messageId = Number(await hotGet(env,key));
  if (!Number.isSafeInteger(messageId) || messageId<=0 || messageId===card) return;
  try {
    await tg("deleteMessage",{chat_id:id,message_id:messageId},env);
  } catch(e) {
    if (!/message to delete not found/i.test(e.message)) return;
  }
  await hotDelete(env,key);
}

async function settingsCard(env, id, messageId, text, markup, entities) {
  const body = {chat_id:id, text, entities, reply_markup:markup};
  if (messageId) {
    try {
      await richCall("editMessageText",{...body,message_id:messageId},env);
      return {message_id:messageId};
    } catch(e) {
      if (!/not found|can't be edited|no text|too long/i.test(e.message)) throw e;
    }
  }
  return richCall("sendMessage",body,env);
}

async function receiptPanel(env, say, action) {
  const seconds = await receiptSeconds(env);
  const enabled = !JSON.parse(await hotGet(env,"receipt") || "null")?.off;
  const rows = [
    [settingButton(enabled ? "关闭回执" : "开启回执",enabled ? "ack off" : "ack reset")],
    [settingButton("⏱ 自动删除 · " + (seconds===null ? "默认" : seconds ? seconds+" 秒" : "保留"), "ack timer")]
  ];
  if (action==="timer" || action==="custom") {
    const times = [0,3,5,10,20].map(n=>settingButton((n===seconds?"✅ ":"")+(n?n+" 秒":"保留"),"ack timer "+n));
    return say("⏱ 转发回执 · 自动删除\n\n所有语言共用。\n默认首次提示 5 秒后删除，自定义回执默认保留。\n选择「保留」可让回执一直显示。",settingsBack({
      inline_keyboard:[times.slice(0,3),times.slice(3).concat(settingButton("自定义秒数","ack custom"))]
    },"ack"));
  }
  return rows;
}

async function configuredLanguages(env,kind) {
  const tags = new Set();
  if (env.BOT_DB && await d1Available(env)) {
    const rows = await env.BOT_DB.prepare(
      "SELECT key FROM hot_kv WHERE key LIKE ? AND (expires_at IS NULL OR expires_at > ?)"
    ).bind(kind+":%",Date.now()).all();
    for (const row of rows.results) {
      const tag = row.key.slice(kind.length+1);
      if (/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(tag)) tags.add(tag);
    }
  } else {
    for (const code of Object.keys(UI)) if (await hotGet(env,kind+":"+code)) tags.add(code);
  }
  if (kind==="ack" && JSON.parse(await hotGet(env,"receipt")||"null")?.text) tags.add("zh");
  return tags;
}

async function privateSettings(message, env, cmd, arg, authorized=false) {
  const id = message.from.id;
  const card = message.settingsCardId;
  await removePreview(env,id,card);
  const sid=message.sourceScope;
  const prefix=sid ? "src:"+sid+":" : "";
  const tag=sid && await sourceTag(env,sid);
  if(sid && !tag) return settingsCard(env,id,card,"来源已删除。",settingsBack(null,"source"));
  const say = (text, markup, entities) => {
    if(sid) for(const b of markup.inline_keyboard.flat()){
      b.callback_data="cfg:"+sourceRoute(sid,b.callback_data.slice(4));
    }
    return settingsCard(env,id,card,text,markup,entities);
  };

  const prompt = message.reply_to_message;
  const legacyEdit = prompt?.from?.is_bot && prompt.text?.startsWith("⚙️ 编辑");
  const setting = cmd.startsWith("/") && Object.hasOwn(LABEL,cmd.slice(1));
  if (!isOwner(id,env)) return true;
  if (!authorized && !legacyEdit && !setting && !["/settings","/help","/source"].includes(cmd) && !ADMIN_COMMAND_NAMES.has(cmd)) return false;
  if (!authorized && !await isGroupAdmin(message,env)) return true;
  const key = "settings_input:"+id;
  if (legacyEdit || (!card && (!cmd.startsWith("/") || cmd==="/cancel"))) {
    const previous = legacyEdit ? await hotGet(env,"edit:"+id+":"+prompt.message_id) : null;
    const session = previous ? {target:previous} : JSON.parse(await hotGet(env,key) || "null");
    if (session && (!prompt || previous || prompt.message_id===session.card)) {
      const {target} = session;
      const next={...message,reply_to_message:null,settingsCardId:session.card};
      if(target==="newSource" || target.startsWith("rename:")){
        const name=message.text?.trim()||"";
        const old=target==="newSource" ? null : await sourceTag(env,target.split(":")[1]);
        await hotDelete(env,key);
        if(cmd==="/cancel" || (target!=="newSource" && !old)) return privateSettings(next,env,"/source","",true);
        if(!name || name==="reset" || (!old && (!SOURCE_RE.test(name.split(/\s+/)[0]) || /\sreset$/.test(name))))
          return settingsCard(env,id,session.card,"请输入有效文本，reset 为保留字。",settingsBack(null,"source"));
        return privateSettings(next,env,"/source",old ? old+" "+name:name,true);
      }
      const parts=target.split(":");
      const scope=parts[0]==="src" ? parts[1] : null;
      if(scope && !await sourceTag(env,scope)){
        await hotDelete(env,key);
        return privateSettings(next,env,"/source","",true);
      }
      const [kind,lang] = scope ? parts.slice(2):parts;
      const back = settingsBack(null, scope ? sourceRoute(scope,kind+" "+lang+" view") : target==="timer" ? "ack timer" : kind+" "+lang+" view");
      const report = text => settingsCard(env,id,session.card,text,back);
      if (cmd!=="/cancel") {
        if (target==="timer") {
          if (!/^([1-9]|1[0-9]|2[0-5])$/.test(message.text?.trim() || ""))
            return report("请输入 1 到 25 之间的整数秒数。");
          if (!await hotPut(env,"ack_seconds",message.text.trim())) return report("保存失败，请重试。");
        } else {
          const photo = message.photo?.at(-1)?.file_id;
          if (message.media_group_id || (!message.text && !(photo && ["welcome","returning"].includes(kind))))
            return report("请发送文字。欢迎语还可以发送一张带说明的图片。");
          if (kind==="verified" && message.text.length>1024) return report("请缩短到 1024 字符以内再发送。");
          const item = photo ? {photo,caption:message.caption || "",caption_entities:message.caption_entities}
            : {text:message.text,entities:message.entities};
          if (!await hotPut(env,target,JSON.stringify(item))) return report("保存失败，请重试。");
        }
      }
      await hotDelete(env,previous ? "edit:"+id+":"+prompt.message_id : key);
      const route = target==="timer" ? "/ack" : "/"+kind;
      return privateSettings({...message,reply_to_message:null,settingsCardId:session.card,
        sourceScope:scope,notice:cmd==="/cancel" ? "已取消" : "已保存"},env,route,target==="timer"?"timer":lang+" view",true);
    }
    if (legacyEdit) return say("编辑已结束。",settingsBack());
  }
  const activeInput = JSON.parse(await hotGet(env,key) || "null");
  if (activeInput) {
    if (activeInput.card!==card) await removePreview(env,id,activeInput.card);
    await hotDelete(env,key);
  }
  if (cmd==="/source") return sourceSettings(env,say,arg,id);
  if (cmd==="/settings") {
    if (!card) await tg("setMyCommands",{commands:PRIVATE_COMMANDS,scope:{type:"chat",chat_id:id}},env).catch(()=>{});
    return say("⚙️ 机器人设置\n\n选择要修改的内容。欢迎语、验证和回执可按语言单独设置。\n封禁和解封请在管理群操作。",{inline_keyboard:PANEL});
  }
  if (!setting) {
    if (!ADMIN_COMMAND_NAMES.has(cmd) && cmd!=="/help") return false;
    await handleAdminCommand(message,message.text,env);
    return true;
  }
  const kind=cmd.slice(1);
  const [selected,action] = locale(arg).split(/\s+/);
  const lang = selected==="default" ? "en" : selected;
  const notice = (tag ? "🔗 "+tag+"\n":"")+(message.notice ? message.notice+"\n\n" : "");
  const input = async (target,body,back,entities) => {
    const sent = await say(body,settingsBack(null,back),entities);
    if (!await hotPut(env,key,JSON.stringify({target,card:sent.message_id}),600))
      return settingsCard(env,id,sent.message_id,"编辑暂不可用，请重试。",settingsBack(null,back));
    return sent;
  };
  if (!sid && kind==="verify" && ["hide","show"].includes(lang)) {
    const hide = lang==="hide";
    if (!await hotPut(env,"verify_hint_hidden",hide?"1":"0"))
      return say("保存失败，请重试。",settingsBack(null,"verify"));
    return privateSettings({...message,notice:hide?"已移除提示文字，验证按钮已保留":"已恢复验证提示"},env,cmd,"",true);
  }
  if (!sid && kind==="ack") {
    if (lang==="custom") return input("timer","⏱ 自定义删除时间\n\n直接发送 1–25 之间的整数，单位为秒。","ack timer");
    if (lang==="timer") {
      if (action!==undefined) {
        if (!/^(0|[1-9]|1[0-9]|2[0-5])$/.test(action) || !await hotPut(env,"ack_seconds",action))
          return say("秒数无效或保存失败。",settingsBack(null,"ack timer"));
      }
      return receiptPanel(env,(t,m)=>say(notice+t,m),"timer");
    }
    if (["off","reset"].includes(lang)) {
      const legacy=JSON.parse(await hotGet(env,"receipt") || "{}");
      legacy.off=lang==="off";
      if (!await hotPut(env,"receipt",JSON.stringify(legacy))) return say("保存失败。",settingsBack(null,"ack"));
      return privateSettings({...message,notice:legacy.off?"回执已关闭":"回执已开启"},env,cmd,"",true);
    }
  }
  if (!/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(lang) || lang.length>30) {
    const saved=await configuredLanguages(env,prefix+kind);
    const languages=[...new Set([...Object.keys(UI),...saved])];
    const buttons=languages.map(k=>{
      const name=LANGUAGE_NAMES[Object.keys(UI).indexOf(k)] || k;
      return settingButton((saved.has(k)?"✅ ":"")+name,kind+" "+k+" view");
    });
    const rows = !sid && kind==="ack" ? await receiptPanel(env,say) : [];
    if (!sid && kind==="verify") {
      const hidden = await hotGet(env,"verify_hint_hidden")==="1";
      rows.push([settingButton(hidden ? "显示验证提示" : "移除验证提示",hidden ? "verify show" : "verify hide")]);
    }
    while (buttons.length) rows.push(buttons.splice(0,2));
    return say(notice+LABEL[kind]+" · 选择语言\n\n✅ 表示已自定义。未设置时"+(sid?"沿用全局设置。":"使用该语言内置文案。\n添加其他语言可发送 "+cmd+" it。"),settingsBack({inline_keyboard:rows}));
  }
  const target=prefix+kind+":"+lang;
  const parent=kind+" "+lang+" detail";
  if (action==="reset" || action==="delete") {
    await hotDelete(env,target);
    if (target==="ack:zh") {
      const legacy=JSON.parse(await hotGet(env,"receipt")||"null");
      if (legacy?.text) await hotPut(env,"receipt",JSON.stringify({off:!!legacy.off}));
    }
    if (await hotGet(env,target)) return say("删除失败，请重试。",settingsBack(null,parent));
    return privateSettings({...message,notice:"已恢复 "+lang+" 默认内容"},env,cmd,"",true);
  }
  if (action==="confirm") return say("删除 "+LABEL[kind]+" ("+lang+") 的自定义内容？\n删除后将"+(sid?"沿用全局设置。":"使用内置文案。"),settingsBack({
    inline_keyboard:[[settingButton("确认删除",kind+" "+lang+" delete")]]
  },parent));
  const item=await template(env,kind,lang,true,sid);
  const saved=!!await hotGet(env,target) || (target==="ack:zh" && JSON.parse(await hotGet(env,"receipt")||"null")?.text);
  const title=notice+LABEL[kind]+" · "+lang+"  "+(saved?"✅ 已自定义":sid?"沿用全局":"内置默认");
  const buttons=[[settingButton("✏️ 修改内容",kind+" "+lang+" edit")]];
  if (saved) buttons.push([settingButton("删除此语言应答语",kind+" "+lang+" confirm")]);
  const view=["view","preview","detail"].includes(action);
  const instruction=["welcome","returning"].includes(kind) ? "直接发送文字或单张图片，可带说明。" : "直接发送文字，可含大会员表情。";
  const note = kind==="blocked" ? "\n系统会在下方添加本地化的申请解封按钮，后续步骤使用内置翻译。" : "";
  const header=title+note+(view?"":"\n\n"+instruction+"10 分钟内有效。"+(kind==="verified"?"最多 1024 个字符。":""))+"\n\n当前内容\n";
  const original=item.text || item.caption || (item.photo?"（图片无说明）":"");
  let body=header+original;
  let entities=(item.entities || item.caption_entities || []).map(e=>({...e,offset:e.offset+header.length}));
  const separate = item.photo || body.length>4096;
  const preview = separate && action!=="detail";
  if (separate) {
    buttons.unshift([settingButton("查看原内容",kind+" "+lang+" preview")]);
    body = header+(preview ? "请查看下方预览，返回时会自动删除。" :
      original.slice(0,600)+(original.length>600?"…":""));
    entities=[];
  }
  const sent = view
    ? await say(body,settingsBack({inline_keyboard:buttons},kind),entities)
    : await input(target,body,parent,entities);
  if (preview && sent?.message_id) {
    const extra = await sendRich(env,id,item);
    if (extra?.message_id && !await hotPut(env,previewKey(id,sent.message_id),String(extra.message_id),172800))
      await tg("deleteMessage",{chat_id:id,message_id:extra.message_id},env).catch(()=>{});
  }
  return true;
}
async function ensureMenuRegistered(env) {
  try {
    const key = "menu_version:"+routingScope(env)+":"+ownerId(env);
    const current = await env.BOT_DATA.get(key);
    if (current === MENU_VERSION) return;
    await registerCommands(env);
    // Retire only stock profile text. BotFather owns all future edits.
    if (await env.BOT_DATA.get(key+":botfather")!=="1") {
      const about=await tg("getMyShortDescription",{},env);
      const details=await tg("getMyDescription",{},env);
      if (about.short_description==="直接发消息联系管理员。")
        await tg("setMyShortDescription",{short_description:""},env);
      if (details.description==="你好！请直接发送文字、图片、视频或文件，管理员收到后会尽快回复。")
        await tg("setMyDescription",{description:""},env);
      await env.BOT_DATA.put(key+":botfather","1");
    }
    await env.BOT_DATA.put(key, MENU_VERSION);
  } catch (e) {
    console.error("ensureMenuRegistered failed:", e?.message || String(e));
  }
}

// 管理菜单只注册到绑定所有者的私聊和指定群成员作用域。
async function registerCommands(env) {
  const adminId = adminChatId(env);
  await tg("setMyCommands", { commands: USER_COMMANDS, scope: { type: "default" } }, env);
  await tg("setMyCommands", { commands: USER_COMMANDS, scope: { type: "all_private_chats" } }, env);
  await tg("deleteMyCommands",{scope:{type:"chat",chat_id:adminId}},env);
  await tg("deleteMyCommands",{scope:{type:"chat_administrators",chat_id:adminId}},env);
  const owner = ownerId(env);
  if (owner) {
    await tg("setMyCommands",{commands:GROUP_COMMANDS,scope:{type:"chat_member",chat_id:adminId,user_id:owner}},env);
    try {
      await tg("setMyCommands",{commands:PRIVATE_COMMANDS,scope:{type:"chat",chat_id:owner}},env);
    } catch (error) {
      if (!/chat not found|bot was blocked/i.test(error.message)) throw error;
    }
  }


  return { userCommands: USER_COMMANDS.length, adminCommands: PRIVATE_COMMANDS.length };
}

// Webhook 自检：edited_message 必须在 allowed_updates 里，编辑事件才会
// 推送到 Worker。历史上设置 webhook 时若只订阅了 message，编辑同步就
// 永远收不到事件。这里在首次处理更新时检查一次，发现缺失就用当前
// 注册的 URL 和现有密钥重新 setWebhook 补齐，不改变任何其他配置。
let webhookEnsured = false;

async function ensureWebhook(env) {
  try {
    const info = await tg("getWebhookInfo", {}, env);
    const allowed = info?.allowed_updates;
    if (!info?.url) return false;
    const required = ["message","edited_message","callback_query","message_reaction","my_chat_member"];
    if (Array.isArray(allowed) && required.every(k=>allowed.includes(k))) return true;
    await tg("setWebhook", {
      url: info.url,
      secret_token: env.WEBHOOK_SECRET,
      allowed_updates: [...new Set([...(allowed || []),...required])],
      drop_pending_updates: false
    }, env);
    return true;
  } catch (error) {
    console.error("ensureWebhook failed:", error?.message || String(error));
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    selfOrigin = url.origin;

    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      if (!env.BOT_DB) {
        return new Response(
          "Worker configuration incomplete: BOT_DB (D1) binding is required",
          { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } });
      }
      return new Response("Telegram two-way bot is running", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" }
      });
    }

    if (request.method === "GET" && url.pathname === "/debug") {
      return Response.json({
        worker: "telegram-two-way-bot",
        version: "embedded-buttons-v16",
        hasBotToken: Boolean(env.BOT_TOKEN),
        hasAdminChatId: Boolean(env.ADMIN_CHAT_ID),
        hasWebhookSecret: Boolean(env.WEBHOOK_SECRET),
        hasKvBinding: Boolean(env.BOT_DATA),
        hasD1Binding: Boolean(env.BOT_DB)
      });
    }

    if (url.pathname === "/verify" && request.method === "GET") {
      return new Response(localizedPage(url), {
        headers: { "content-type": "text/html; charset=utf-8" }
      });
    }

    if (url.pathname === "/verify/img" && request.method === "GET") {
      if (!env.BOT_DATA || !env.BOT_DB) return new Response("Worker configuration incomplete: BOT_DB (D1) binding is required", { status: 500 });
      return handleVerifyImg(url, env);
    }

    if (url.pathname === "/verify/challenge" && request.method === "POST") {
      if (!env.BOT_TOKEN || !env.BOT_DATA || !env.BOT_DB) {
        return Response.json({ ok: false, error: "config" }, { status: 500 });
      }
      return handleVerifyChallenge(request, env);
    }

    if (url.pathname === "/verify/toquiz" && request.method === "POST") {
      if (!env.BOT_TOKEN || !env.BOT_DATA || !env.BOT_DB) {
        return Response.json({ ok: false, error: "config" }, { status: 500 });
      }
      return handleVerifyToQuiz(request, env);
    }

    if (url.pathname === "/verify/submit" && request.method === "POST") {
      if (!env.BOT_TOKEN || !env.BOT_DATA || !env.BOT_DB) {
        return Response.json({ ok: false, error: "config" }, { status: 500 });
      }
      return handleVerifySubmit(request, env, ctx);
    }

    if (request.method !== "POST") {
      return new Response("Not found", { status: 404 });
    }

    if (!env.BOT_TOKEN || !env.ADMIN_CHAT_ID || !env.WEBHOOK_SECRET || !env.BOT_DATA || !env.BOT_DB) {
      console.error("Missing Worker configuration");
      return new Response("Worker configuration incomplete", { status: 500 });
    }

    const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
    if (suppliedSecret !== env.WEBHOOK_SECRET) {
      return new Response("Forbidden", { status: 403 });
    }

    if (!webhookEnsured) {
      webhookEnsured = await ensureWebhook(env);
      await ensureMenuRegistered(env);
      if (ctx?.waitUntil) ctx.waitUntil(spamTopic(env).catch(()=>console.warn("Unable to initialize moderation topic")));
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    // Webhook 去重：Telegram 在响应超时或连接异常时会重发同一条 update。
    // 没有去重时同一条用户消息会被处理两次；话题删除后重建要调好几
    // 次 Telegram 接口、响应慢，重发更容易撞上，两次处理会各自重建
    // 一个话题（2026-12-10 实测：删话题后用户发 1 条消息冒出两个话题）。
    // 先记再处理，24 小时过期；处理中途异常也照常返回 200，Telegram
    // 不会因此重发，所以先记不会丢消息。
    try {
      if (!await acceptChat(update,env)) return new Response("OK");
    } catch {
      return new Response("Chat check unavailable",{status:503});
    }
    if (update.update_id != null && !update.message_reaction) {
      // D1 原子去重；D1 故障 fail-open，不退回 KV 写。
      if (!(await claimUpdate(env, update.update_id))) {
        return new Response("OK", { status: 200 });
      }
    }

    try {
      if (update.my_chat_member) await handlePrivateBlock(update.my_chat_member,env);
      if (update.message) {
        await handleMessage(update.message, env, ctx);
      }

      if (update.edited_message) {
        await handleEditedMessage(update.edited_message, env);
      }

      if (update.callback_query) {
        await handleCallbackQuery(update.callback_query, env, ctx);
      }

      if (update.message_reaction) {
        await handleMessageReaction(update.message_reaction, env);
      }
      return new Response("OK", { status: 200 });
    } catch (error) {
      console.error("Update processing failed:", error?.stack || error?.message || String(error));
      // 返回 200，避免 Telegram 因单条异常更新持续重试；详细错误查看 Worker Logs。
      return new Response("OK", { status: 200 });
    }
  }
};

async function tg(method, body, env) {
  const response = await fetch(`${TG_API}/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`Telegram ${method}: invalid response (${response.status})`);
  }

  if (!response.ok || !data.ok) {
    const error = new Error(`Telegram ${method} failed: ${data.description || response.status}`);
    error.telegramStatus = data.error_code || response.status;
    throw error;
  }
  return data.result;
}

function ownerId(env) {
  const value = String(env.OWNER_ID || "").trim();
  return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

function isOwner(id,env) {
  return !!ownerId(env) && Number(id)===ownerId(env);
}

function routingScope(env) {
  const bot = String(env.BOT_TOKEN || "").split(":")[0];
  if (!/^\d+$/.test(bot)) throw new Error("Invalid bot identifier");
  return bot+":"+adminChatId(env);
}

async function acceptChat(update, env) {
  const membership = update.my_chat_member;
  const chat = membership?.chat || update.message?.chat || update.edited_message?.chat ||
    update.message_reaction?.chat || update.callback_query?.message?.chat || update.channel_post?.chat;
  if (!chat) return !update.callback_query;
  if (chat.type==="private" || chat.id===adminChatId(env)) return true;
  if (["group","supergroup","channel"].includes(chat.type)) {
    if (membership && ["left","kicked"].includes(membership.new_chat_member?.status)) return false;
    try {
      await tg("leaveChat",{chat_id:chat.id},env);
    } catch (error) {
      if (!/not a member|chat not found|already left|kicked/i.test(error.message)) throw error;
    }
  }
  return false;
}

function adminChatId(env) {
  const id = Number(env.ADMIN_CHAT_ID);
  if (!Number.isSafeInteger(id)) {
    throw new Error("ADMIN_CHAT_ID 必须是数字形式的群组 chat_id");
  }
  return id;
}

function displayName(user) {
  return [user.first_name, user.last_name].filter(Boolean).join(" ") || "未设置昵称";
}

function usernameText(user) {
  return user.username ? `@${user.username}` : "未设置";
}

// ---------- 存储层：D1 热数据 + KV 低频/兜底 ----------
// 聊天热路径（每条消息必写：去重、emap、资料、刷屏、验证临时
// 状态）走 D1；KV 只留配置、封禁记录等低频数据与回滚同步。
// BOT_DB 为必填绑定（入口已拦截未绑定情况）；旧 KV 数据只在
// 迁移回填时读，不再往 KV 写聊天热数据。
// 表：hot_kv(key,value,expires_at) 镜像 KV 临时键；
// user_state 一行一个用户（资料/验证/封禁/话题/禁言/申诉状态），
// kv_backfilled=1 表示已把旧 KV 状态合并进来，之后不再读 KV。
function useD1Sync(env) {
  return Boolean(env?.BOT_DB);
}

async function d1Available(env) {
  if (!useD1Sync(env)) return false;
  if (d1Ready) return true;
  return ensureD1(env);
}

// 配置内存缓存：屏蔽词/开关/强度/刷屏规则每条消息都要读，
// 缓存 45 秒，管理员命令改配置时主动失效本 isolate 的缓存。
const CONFIG_CACHE_TTL_MS = 45 * 1000;
const configCaches = new WeakMap();

async function cachedConfig(env, key, loader) {
  let map = configCaches.get(env);
  if (!map) {
    map = new Map();
    configCaches.set(env, map);
  }
  const hit = map.get(key);
  if (hit && Date.now() - hit.at < CONFIG_CACHE_TTL_MS) return hit.value;
  const value = await loader();
  map.set(key, { at: Date.now(), value });
  return value;
}

function invalidateConfig(env, key) {
  const map = configCaches.get(env);
  if (!map) return;
  if (key) map.delete(key);
  else map.clear();
}

// hot_kv 过期清理：每 32 次热写入顺带删一批过期行，不加 cron。
let hotWriteCount = 0;
async function maybeCleanupHotKv(env) {
  hotWriteCount += 1;
  if (hotWriteCount % 32 !== 0) return;
  try {
    await env.BOT_DB.prepare(
      "DELETE FROM hot_kv WHERE key IN (" +
      "SELECT key FROM hot_kv WHERE expires_at IS NOT NULL AND expires_at <= ? " +
      "ORDER BY expires_at LIMIT 100)"
    ).bind(Date.now()).run();
  } catch {}
}

// 过渡期兜底读 KV 的键前缀：部署前写入 KV 的 emap/验证临时
// 状态在 D1 未命中时仍能读到；hotDelete 会连 KV 一起删，
// 避免旧值在删除后被兜底读复活。
const HOT_KV_FALLBACK_PREFIXES = [
  "emap:", "vhold:", "vprompt", "vquiz", "vchal", "vfail:",
  "vcool:", "spam:", "aswarn:", "asnotice:", "topic_rebuilt_at:"
];

async function hotGet(env, key) {
  if (await d1Available(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT value, expires_at FROM hot_kv WHERE key = ?"
      ).bind(key).first();
      if (row) {
        if (row.expires_at != null && Number(row.expires_at) <= Date.now()) return null;
        return row.value;
      }
    } catch (e) {
      console.error("hotGet D1 failed:", key, e?.message || String(e));
    }
  }
  if (HOT_KV_FALLBACK_PREFIXES.some(prefix => key.startsWith(prefix))) {
    try {
      return await env.BOT_DATA.get(key);
    } catch {
      return null;
    }
  }
  return null;
}

async function hotPut(env, key, value, ttlSeconds) {
  const expiresAt = ttlSeconds ? Date.now() + ttlSeconds * 1000 : null;
  if (await d1Available(env)) {
    try {
      await env.BOT_DB.prepare(
        "INSERT INTO hot_kv (key, value, expires_at) VALUES (?, ?, ?) " +
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value, " +
        "expires_at = excluded.expires_at"
      ).bind(key, String(value), expiresAt).run();
      await maybeCleanupHotKv(env);
      return true;
    } catch (e) {
      // D1 写失败不再退回 KV 写：KV 写额度太小，宁可丢一条
      // 临时映射（编辑/表情同步少一次），也不烧 KV 额度。
      console.error("hotPut D1 failed:", key, e?.message || String(e));
    }
  }
  return false;
}

async function hotDelete(env, key) {
  if (await d1Available(env)) {
    try {
      await env.BOT_DB.prepare("DELETE FROM hot_kv WHERE key = ?").bind(key).run();
    } catch (e) {
      console.error("hotDelete D1 failed:", key, e?.message || String(e));
    }
  }
  // 连 KV 旧键一起删，防止过渡期兜底读把已删状态读回来。
  try {
    await env.BOT_DATA.delete(key);
  } catch {}
}

// Webhook 去重：D1 原子 INSERT OR IGNORE，changes=0 即重复。
// D1 故障时 fail-open 放行，不把正常消息误判为重复丢掉。
async function claimUpdate(env, updateId) {
  const key = `update_seen:${updateId}`;
  const now = Date.now();
  if (await d1Available(env)) {
    try {
      const results = await env.BOT_DB.batch([
        env.BOT_DB.prepare(
          "DELETE FROM hot_kv WHERE key = ? AND expires_at IS NOT NULL AND expires_at <= ?"
        ).bind(key, now),
        env.BOT_DB.prepare(
          "INSERT OR IGNORE INTO hot_kv (key, value, expires_at) VALUES (?, ?, ?)"
        ).bind(key, "1", now + 86400 * 1000)
      ]);
      await maybeCleanupHotKv(env);
      return Number(results?.[1]?.meta?.changes ?? 1) > 0;
    } catch (e) {
      console.error("claimUpdate D1 failed, fail-open:", e?.message || String(e));
      return true;
    }
  }
  // 无 D1 时入口已拦截；走到这里说明 D1 暂时不可用，
  // fail-open 放行，不退回 KV 写去重记录。
  return true;
}

function parseProfileRaw(raw) {
  try {
    const profile = typeof raw === "string" ? JSON.parse(raw) : raw;
    return profile && typeof profile === "object" ? profile : null;
  } catch {
    return null;
  }
}

const USER_STATE_FIELDS = {
  profile: ["profile", value => value == null ? null : JSON.stringify(value)],
  username: ["username", value => value || null],
  verified: ["verified", value => value ? 1 : 0],
  banned: ["banned", value => value ? 1 : 0],
  topicClosed: ["topic_closed", value => value ? 1 : 0],
  topicThreadId: ["topic_thread_id", value => value == null ? null : Number(value)],
  mutedUntil: ["muted_until", value => Number(value) || 0],
  appealState: ["appeal_state", value => value || null],
  appealStateExpiresAt: ["appeal_state_expires_at", value => value == null ? null : Number(value)],
  aswhite: ["aswhite", value => value ? 1 : 0],
  kvBackfilled: ["kv_backfilled", value => value ? 1 : 0]
};

// user_state 部分更新（upsert）；失败只记日志返回 false，
// 调用方对资料等关键数据自行兜底写 KV。
async function updateUserState(env, userId, fields, state = null) {
  const entries = Object.entries(USER_STATE_FIELDS)
    .filter(([name]) => Object.prototype.hasOwnProperty.call(fields, name));
  if (!entries.length) return true;
  if (!(await d1Available(env))) return false;
  const columns = entries.map(([, [column]]) => column);
  const values = entries.map(([name, [, convert]]) => convert(fields[name]));
  const sql =
    `INSERT INTO user_state (user_id, ${columns.join(", ")}, updated_at) ` +
    `VALUES (${["?", ...columns.map(() => "?"), "?"].join(", ")}) ` +
    "ON CONFLICT(user_id) DO UPDATE SET " +
    columns.map(column => `${column} = excluded.${column}`).join(", ") +
    ", updated_at = excluded.updated_at";
  try {
    await env.BOT_DB.prepare(sql)
      .bind(String(userId), ...values, Date.now()).run();
  } catch (e) {
    console.error("updateUserState failed:", userId, e?.message || String(e));
    return false;
  }
  if (state) {
    for (const [name] of entries) state[name] = fields[name];
  }
  return true;
}

function stateFromParts(userId, parts) {
  const now = Date.now();
  const appealState = parts.appealState &&
    (!parts.appealStateExpiresAt || parts.appealStateExpiresAt > now)
    ? parts.appealState : null;
  return {
    userId: String(userId),
    profile: parts.profile || null,
    username: parts.username || "",
    verified: Boolean(parts.verified),
    banned: Boolean(parts.banned),
    topicClosed: Boolean(parts.topicClosed),
    topicThreadId: parts.topicThreadId ? Number(parts.topicThreadId) : null,
    mutedUntil: Number(parts.mutedUntil) || 0,
    appealState,
    appealStateExpiresAt: appealState ? (parts.appealStateExpiresAt || null) : null,
    aswhite: Boolean(parts.aswhite),
    aswarnRaw: parts.aswarnRaw || null
  };
}

async function readLegacyUserState(env, userId) {
  const get = async key => {
    try {
      return await env.BOT_DATA.get(key);
    } catch {
      return null;
    }
  };
  const [verified, ban, topicClosed, profileRaw, userTopic, muted,
    appealState, aswhite, aswarn] = await Promise.all([
    get(`verified:${userId}`), get(`ban:${userId}`),
    get(`topic_closed:${userId}`), get(`profile:${userId}`),
    get(`user_topic:${userId}`), get(`muted:${userId}`),
    get(`appeal_state:${userId}`), get(`aswhite:${userId}`),
    get(`aswarn:${userId}`)
  ]);
  const profile = parseProfileRaw(profileRaw);
  let mutedUntil = 0;
  if (muted === "perm") mutedUntil = -1;
  else if (muted && Number(muted) > Date.now()) mutedUntil = Number(muted);
  return {
    profile,
    username: String(profile?.username || "").toLowerCase(),
    verified: verified === "1",
    banned: ban === "1",
    topicClosed: topicClosed === "1",
    topicThreadId: userTopic ? Number(userTopic) : null,
    mutedUntil,
    appealState: appealState || null,
    appealStateExpiresAt: appealState ? Date.now() + 3600 * 1000 : null,
    aswhite: aswhite === "1",
    aswarnRaw: aswarn || null
  };
}

// 一次读取用户状态和反广告提醒。
// 之后 kv_backfilled=1，热路径零 KV 读。无 D1 返回 null，
// 调用方走原 KV 逻辑；D1 查询故障时用 KV 旧键拼状态兜底。
async function loadUserState(env, userId) {
  userId = String(userId);
  if (!(await d1Available(env))) return null;
  let row = null;
  try {
    row = await env.BOT_DB.prepare(
      "SELECT u.profile, u.username, u.verified, u.banned, u.topic_closed, " +
      "u.topic_thread_id, u.muted_until, u.appeal_state, " +
      "u.appeal_state_expires_at, u.aswhite, u.kv_backfilled, " +
      "h2.value AS aswarn_value, h2.expires_at AS aswarn_expires_at " +
      "FROM (SELECT ? AS base_id) base " +
      "LEFT JOIN user_state u ON u.user_id = base.base_id " +
      "LEFT JOIN hot_kv h2 ON h2.key = 'aswarn:' || base.base_id"
    ).bind(userId).first();
  } catch (e) {
    console.error("loadUserState D1 failed, fallback KV:", e?.message || String(e));
    return scopedState(env,userId, await readLegacyUserState(env, userId));
  }
  const now = Date.now();
  const aswarnRaw = row?.aswarn_value &&
    (row.aswarn_expires_at == null || Number(row.aswarn_expires_at) > now)
    ? row.aswarn_value : null;
  const fromRow = {
    profile: parseProfileRaw(row?.profile),
    username: row?.username || "",
    verified: Number(row?.verified) === 1,
    banned: Number(row?.banned) === 1,
    topicClosed: Number(row?.topic_closed) === 1,
    topicThreadId: row?.topic_thread_id ? Number(row.topic_thread_id) : null,
    mutedUntil: Number(row?.muted_until) || 0,
    appealState: row?.appeal_state || null,
    appealStateExpiresAt: row?.appeal_state_expires_at
      ? Number(row.appeal_state_expires_at) : null,
    aswhite: Number(row?.aswhite) === 1,
    aswarnRaw
  };
  if (Number(row?.kv_backfilled) === 1) return scopedState(env,userId, fromRow);

  const legacy = await readLegacyUserState(env, userId);
  const merged = {
    profile: fromRow.profile || legacy.profile,
    username: fromRow.username || legacy.username,
    verified: fromRow.verified || legacy.verified,
    banned: fromRow.banned || legacy.banned,
    topicClosed: fromRow.topicClosed || legacy.topicClosed,
    topicThreadId: fromRow.topicThreadId || legacy.topicThreadId,
    mutedUntil: fromRow.mutedUntil !== 0 ? fromRow.mutedUntil : legacy.mutedUntil,
    appealState: fromRow.appealState || legacy.appealState,
    appealStateExpiresAt: fromRow.appealState
      ? fromRow.appealStateExpiresAt : legacy.appealStateExpiresAt,
    aswhite: fromRow.aswhite || legacy.aswhite,
    aswarnRaw: fromRow.aswarnRaw || legacy.aswarnRaw
  };
  if (!fromRow.aswarnRaw && legacy.aswarnRaw) {
    await hotPut(env, `aswarn:${userId}`, legacy.aswarnRaw, 86400);
  }
  await updateUserState(env, userId, { ...merged, kvBackfilled: true });
  return scopedState(env,userId, merged);
}

async function getProfile(env, userId, state = null) {
  if (state?.profile) return state.profile;
  if (await d1Available(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT profile FROM user_state WHERE user_id = ?"
      ).bind(String(userId)).first();
      const profile = parseProfileRaw(row?.profile);
      if (profile) return profile;
    } catch (e) {
      console.error("getProfile D1 failed:", e?.message || String(e));
    }
  }
  try {
    return parseProfileRaw(await env.BOT_DATA.get(`profile:${userId}`));
  } catch {
    return null;
  }
}

// 话题 -> 用户反查：D1 user_state 优先，KV topic_user 兜底并回填。
async function getTopicUser(env, threadId) {
  if (!threadId) return null;
  return await hotGet(env,"bound_topic:"+routingScope(env)+":"+threadId);
}

async function scopedState(env,userId,parts) {
  const state = stateFromParts(userId,parts);
  if (state?.topicThreadId && String(await getTopicUser(env,state.topicThreadId))!==String(userId)) {
    state.topicThreadId=null;
    state.topicClosed=false;
  }
  return state;
}

// 注册用户数：D1 资料与 KV 旧资料按 ID 去重合并，避免迁移后变小。
async function countRegisteredUsers(env) {
  const ids = new Set();
  let cursor;
  do {
    const page = await env.BOT_DATA.list({
      prefix: "profile:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });
    for (const item of page.keys) ids.add(item.name.slice("profile:".length));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  if (await d1Available(env)) {
    try {
      const { results } = await env.BOT_DB.prepare(
        "SELECT user_id FROM user_state WHERE profile IS NOT NULL"
      ).all();
      for (const row of results || []) ids.add(String(row.user_id));
    } catch (e) {
      console.error("countRegisteredUsers D1 failed:", e?.message || String(e));
    }
  }
  return ids.size;
}

// 申诉状态：D1 user_state 为准，低频同步一份到 KV 保回滚。
async function setAppealState(env, userId, value, state = null) {
  const expiresAt = value ? Date.now() + 3600 * 1000 : null;
  if (useD1Sync(env)) {
    await updateUserState(env, userId,
      { appealState: value, appealStateExpiresAt: expiresAt }, state);
  }
  try {
    if (value) {
      await env.BOT_DATA.put(`appeal_state:${userId}`, value,
        { expirationTtl: 3600 });
    } else {
      await env.BOT_DATA.delete(`appeal_state:${userId}`);
    }
  } catch {}
  if (state) {
    state.appealState = value;
    state.appealStateExpiresAt = expiresAt;
  }
}

async function getAppealState(env, userId, state = null) {
  if (state) return state.appealState;
  const loaded = await loadUserState(env, userId);
  if (loaded) return loaded.appealState;
  try {
    return await env.BOT_DATA.get(`appeal_state:${userId}`);
  } catch {
    return null;
  }
}

// 验证通过打标：KV verified: 低频同步一份保回滚，D1 为准。
async function markVerified(env, userId, state = null) {
  try {
    await env.BOT_DATA.put(`verified:${userId}`, "1");
  } catch {}
  await updateUserState(env, userId, { verified: true }, state);
  if (state) state.verified = true;
}

async function saveProfile(user, env, state = null) {
  const id = String(user.id);
  const profile = {
    id,
    firstName: user.first_name || "",
    lastName: user.last_name || "",
    username: user.username || "",
    display: displayName(user), language: user.language_code || state?.profile?.language || "",
    updatedAt: Date.now()
  };

  if (!state) state = await loadUserState(env, id);
  const old = state?.profile || null;
  const changed = !old ||
    old.display !== profile.display ||
    old.username !== profile.username;
  const usernameLower = profile.username.toLowerCase();
  // 资料没变就不写：热路径每条消息零写入。
  if (!old || changed || profile.language !== old.language || (state && state.username !== usernameLower)) {
    const ok = await updateUserState(env, id,
      { profile, username: usernameLower }, state);
    if (!ok) {
      // D1 写失败兜底写 KV，资料不丢。
      try {
        if (old?.username &&
            old.username.toLowerCase() !== usernameLower) {
          await env.BOT_DATA.delete(`username:${old.username.toLowerCase()}`);
        }
        if (profile.username) {
          await env.BOT_DATA.put(`username:${usernameLower}`, id);
        }
        await env.BOT_DATA.put(`profile:${id}`, JSON.stringify(profile));
      } catch {}
    }
  } else if (state) {
    state.profile = profile;
  }
  return { profile, changed, isNew: !old };
}

// 用户主页按钮：tg://user?id= 链接按用户 ID 打开主页，
// 没有设置 @用户名的用户也能点开（t.me 链接对这类用户不存在）。
function profileButton(userId) {
  return {inline_keyboard:[[{text:"👤 查看用户主页",url:"tg://user?id="+userId}]]};
}

async function getTopicForUser(userId,user,env,state=null) {
  if (state?.topicThreadId) return Number(state.topicThreadId);
  if (!env.BOT_DB || !await d1Available(env)) return createUserTopic(userId,user,env,state);
  // Two starts, or a start and a first message, can arrive concurrently.
  const key = "topic_create:"+routingScope(env)+":"+userId;
  const owner = crypto.randomUUID();
  for (let n=0;n<24;n++) {
    const now=Date.now();
    const result=await env.BOT_DB.prepare(
      "INSERT INTO hot_kv (key,value,expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, expires_at=excluded.expires_at WHERE hot_kv.expires_at <= ?"
    ).bind(key,owner,now+15000,now).run();
    if (result.meta.changes) {
      try {
        const fresh=await loadUserState(env,userId);
        if (fresh?.topicThreadId) {
          if (state) state.topicThreadId=fresh.topicThreadId;
          return Number(fresh.topicThreadId);
        }
        return await createUserTopic(userId,user,env,state||fresh);
      } finally {
        await env.BOT_DB.prepare("DELETE FROM hot_kv WHERE key=? AND value=?").bind(key,owner).run().catch(()=>{});
      }
    }
    await new Promise(resolve=>setTimeout(resolve,250));
    const found=(await loadUserState(env,userId))?.topicThreadId;
    if (found) {
      if (state) state.topicThreadId=found;
      return Number(found);
    }
  }
  throw new Error("Topic creation still pending");
}

async function createUserTopic(userId, user, env, state = null) {
  if (state?.topicThreadId) return Number(state.topicThreadId);
  if (!state) {
    state = await loadUserState(env, userId);
    if (state?.topicThreadId) return Number(state.topicThreadId);
  }
  const key = `user_topic:${userId}`;

  const title = topicTitle(user);
  const info = [
    "📩 新用户会话",
    `昵称：${displayName(user)}`,
    `用户名：${usernameText(user)}`,
    `用户 ID：${userId}`,
    `用户语言：${languageLabel(user)}`,
    "用户来源："+await sourceLabel(env,userId)
  ].join("\n");

  // 建一个新话题、保存映射并发送资料卡，返回话题 ID 与发卡结果。
  // 映射低频同步写 KV（保回滚与 topic_user 反查兜底），D1 为准。
  const createAndCard = async () => {
    let topic;
    try {
      topic = await tg("createForumTopic", {
        chat_id: adminChatId(env),
        name: title
      }, env);
    } catch (e) {
      // 建话题撞上 Telegram 临时错误时隔一秒重试一次（2026-12-02 实测：
            console.error("createForumTopic failed, retrying once", userId, e && e.message);
      await new Promise(r => setTimeout(r, 1200));
      topic = await tg("createForumTopic", {
        chat_id: adminChatId(env),
        name: title
      }, env);
    }
    if (!await hotPut(env,"bound_topic:"+routingScope(env)+":"+topic.message_thread_id,userId))
      throw new Error("Failed to bind new topic");
    await env.BOT_DATA.put(key, String(topic.message_thread_id));
    await env.BOT_DATA.put(`topic_user:${topic.message_thread_id}`, String(userId));
    await updateUserState(env, userId,
      { topicThreadId: Number(topic.message_thread_id) }, state);
    const card = await sendTopicInfoCard(userId, info, env, topic.message_thread_id);
    await hotPut(env,cardKey(env,userId,"title"),title);
    return { threadId: topic.message_thread_id, card };
  };

  const previous=Number(await hotGet(env,cardKey(env,userId,"previous_topic")));
  if (Number.isSafeInteger(previous) && previous>0) {
    let usable=true;
    try { await tg("reopenForumTopic",{chat_id:adminChatId(env),message_thread_id:previous},env); }
    catch(e) {
      if (isMissingTopicError(e)) usable=false;
      else if (!/not modified|TOPIC_NOT_MODIFIED/i.test(e.message)) throw e;
    }
    if (usable) {
      if (!await hotPut(env,"bound_topic:"+routingScope(env)+":"+previous,String(userId))) throw new Error("Failed to bind previous topic");
      await env.BOT_DATA.put(key,String(previous));
      await env.BOT_DATA.put("topic_user:"+previous,String(userId));
      if (!await updateUserState(env,userId,{topicThreadId:previous},state)) throw new Error("Failed to restore previous topic");
      const card=await sendTopicInfoCard(userId,info,env,previous);
      if (card.ok || !card.missing) {
        await hotDelete(env,cardKey(env,userId,"previous_topic"));
        await renameTopic(env,userId,previous,user);
        return previous;
      }
      await hotDelete(env,"bound_topic:"+routingScope(env)+":"+previous);
      await env.BOT_DATA.delete("topic_user:"+previous);
      await env.BOT_DATA.delete(key);
      await updateUserState(env,userId,{topicThreadId:null},state);
    }
    await hotDelete(env,cardKey(env,userId,"previous_topic"));
  }
  let created = await createAndCard();
  if (!created.card.ok && created.card.missing) {
    // 幽灵话题：话题刚建好、在列表里能看到，但 Telegram 往里发消息却
    // 报 thread not found，资料卡两次都发不进去。这种话题留着只是
    // 空壳，当场删掉映射重建一个（最多一次），把卡发进新话题；
    // 第二个话题的发卡结果不再触发重建，后续转发自带失效自愈兜底。
    console.warn(`[topic] ghost topic ${created.threadId} for user ${userId}, recreating once`);
    await hotDelete(env,"bound_topic:"+routingScope(env)+":"+created.threadId);
    await env.BOT_DATA.delete(`topic_user:${created.threadId}`);
    await env.BOT_DATA.delete(key);
    await updateUserState(env, userId, { topicThreadId: null }, state);
    created = await createAndCard();
  }
  return created.threadId;
}

// 话题资料卡：发送失败绝不能中断建话题/转发主流程（2026-11-30 实测：
// 新用户验证通过后集中转发时，发卡撞上临时故障会让整个话题永久
// 缺卡，后续消息又都正常转发，管理员还以为功能坏了）。失败重试一次，
// 再失败只记日志——消息转发优先，卡片只是锦上添花。
// 返回值：成功为 { ok: true }；两次都失败为 { ok: false, missing }，
// missing 表示最后一次失败属于 thread not found 类错误（话题不存在
// 或刚建好不可写），建话题方据此判断要不要当场重建话题。
async function sendTopicInfoCard(userId, info, env, threadId) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const sent = await tg("sendMessage", {
        chat_id: adminChatId(env),
        message_thread_id: threadId,
        text: info,
        reply_markup: await cardButtons(env,userId,threadId)
      }, env);
      await rememberCard(env,userId,sent);
      return { ok: true };
    } catch (e) {
      lastError = e;
      console.error("topic info card failed", userId, e && e.message);
    }
  }
  return { ok: false, missing: isMissingTopicError(lastError) };
}

async function updateTopicProfile(userId, profile, threadId, env) {
  const text = [
    "🔄 用户资料更新",
    `昵称：${profile.display}`,
    `用户名：${profile.username ? "@" + profile.username : "未设置"}`,
    `用户 ID：${userId}`, "用户语言："+(profile.language||"未提供"), "用户来源："+await sourceLabel(env,userId)
  ].join("\n");

  await renameTopic(env,userId,threadId,profile);
  const sent = await tg("sendMessage", {
    chat_id: adminChatId(env),
    message_thread_id: threadId,
    text,
    reply_markup: await cardButtons(env,userId,threadId)
  }, env);
  await rememberCard(env,userId,sent);
}

// ---------- 话题失效自愈 ----------
// 管理员在群里删掉某个用户话题后，KV 里的 user_topic 映射还指向旧
// 话题，往旧话题转发会报「thread not found」并丢消息。这里识别这类
// 报错，清掉旧映射、重建话题，并把失败的操作重试一次。
// （思路来自用户 @zxj868 的反馈与修复稿，2026-11-30 并入。）
function isMissingTopicError(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  return /message_thread_id.*not\s*found|thread.*not\s*found|topic.*not\s*found|topic.*deleted|can'?t write to topic|forum topic/i.test(msg);
}

// 话题被管理员手动「关闭」（Telegram 报 TOPIC_CLOSED）。这不是话题丢了，
// 而是管理员主动结束了这段会话——等同于封禁用户：不要重建话题，
// 也不要转发；否则每次用户发消息都会建出一个新话题（2026-12-10 实测：
// 关一次话题后用户每发一条消息就重建一次，General 里连刷 6 条重建通知）。
function isTopicClosedError(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  return /topic.*closed|closed.*topic|chat.*closed/i.test(msg);
}

async function recreateTopicForUser(userId, user, env, oldThreadId, state = null) {
  console.warn(`[topic] missing for user ${userId}, old thread ${oldThreadId}, recreating`);
  // 节流：60 秒内只重建一次，避免连续消息各建一个话题。
  const lastRebuiltRaw = await hotGet(env, `topic_rebuilt_at:${userId}`);
  const lastRebuilt = lastRebuiltRaw ? Number(lastRebuiltRaw) : 0;
  if (lastRebuilt && Date.now() - lastRebuilt < 60 * 1000) {
    let current = state?.topicThreadId || null;
    if (!current) {
      current = (await loadUserState(env, userId))?.topicThreadId || null;
    }
    if (current) {
      console.warn(`[topic] rebuild throttled for user ${userId}, reusing ${current}`);
      return Number(current);
    }
  }
  await hotPut(env, `topic_rebuilt_at:${userId}`, String(Date.now()), 3600);
  if (oldThreadId) await hotDelete(env,"bound_topic:"+routingScope(env)+":"+oldThreadId);
  if (oldThreadId) await env.BOT_DATA.delete(`topic_user:${oldThreadId}`);
  await env.BOT_DATA.delete(`user_topic:${userId}`);
  await updateUserState(env, userId, { topicThreadId: null }, state);
  const newThreadId = await getTopicForUser(userId, user, env, state);
  try {
    await tg("sendMessage", {
      chat_id: adminChatId(env),
      text: [
        "♻️ 用户话题已自动重建",
        `用户 ID：${userId}`,
        "原因：原话题已不存在（可能被删除）。",
        `新话题 ID：${newThreadId}`
      ].join("\n")
    }, env);
  } catch {
    // 通知失败不影响消息转发，忽略即可。
  }
  return newThreadId;
}

// 把「发到管理群话题」的动作包一层：话题失效时重建并重试一次。
// 注意：Telegram 对已删除话题有时不报错，而是把消息悄悄发到 General，
// 返回的 Message 里 message_thread_id 与请求的不一致（或缺失）。
// 这种情况也要按话题失效处理，否则消息就留在 General 里。
async function withTopicRetry(userId, user, env, threadId, fn, state = null) {
  try {
    const result = await fn(threadId);
    const returnedThreadId = result && typeof result === "object" ? result.message_thread_id : undefined;
    if (returnedThreadId != null && Number(returnedThreadId) !== Number(threadId)) {
      throw new Error(`Telegram message landed in thread ${returnedThreadId ?? "General"} instead of ${threadId} (thread not found)`);
    }
    return { threadId, result };
  } catch (error) {
    // 话题已被管理员关闭：不重建、不重试。关闭 = 结束会话，等同于封禁用户。
    // 顺手把标记记上（关闭事件漏收时的兜底），以后该用户发消息直接
    // 走提醒分支，不再尝试转发。
    if (isTopicClosedError(error)) {
      console.warn(`[topic] closed for user ${userId}, thread ${threadId}, not recreating`);
      await env.BOT_DATA.put(`topic_closed:${userId}`, "1");
      await updateUserState(env, userId, { topicClosed: true }, state);
      return { threadId, result: null, closed: true };
    }
    if (!isMissingTopicError(error)) throw error;
    const newThreadId = await recreateTopicForUser(userId, user, env, threadId, state);
    return { threadId: newThreadId, result: await fn(newThreadId) };
  }
}

async function isBanned(userId, env, state = null) {
  if (state) return Boolean(state.banned);
  const loaded = await loadUserState(env, userId);
  if (loaded) return Boolean(loaded.banned);
  return (await env.BOT_DATA.get(`ban:${userId}`)) === "1";
}

async function isTopicClosed(userId, env, state = null) {
  if (state) return Boolean(state.topicClosed);
  const loaded = await loadUserState(env, userId);
  if (loaded) return Boolean(loaded.topicClosed);
  return (await env.BOT_DATA.get(`topic_closed:${userId}`)) === "1";
}

async function getFilterEnabled(env) {
  return cachedConfig(env, "filter_enabled", async () => {
    const value = await env.BOT_DATA.get("config:filter_enabled");
    return value !== "0";
  });
}

async function getWords(env) {
  const words = await cachedConfig(env, "blocked_words", async () => {
    const raw = await env.BOT_DATA.get("config:blocked_words");
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  return [...words];
}

async function containsBlockedWord(text, env) {
  if (!text || !(await getFilterEnabled(env))) return null;
  const words = await getWords(env);
  const lower = text.toLowerCase();
  return words.find(word => lower.includes(String(word).toLowerCase())) || null;
}

// 静默封禁开关：开启时自动封禁不发任何提醒（管理群、被封用户
// 都不发，新用户也不建话题/发新用户卡），只留封禁记录供
// /banned 查看；关闭时照常提醒。默认关闭。
async function getSilentBanEnabled(env) {
  return cachedConfig(env, "silent_ban", async () =>
    (await env.BOT_DATA.get("config:silent_ban")) === "1");
}

async function setSilentBanEnabled(enabled, env) {
  await env.BOT_DATA.put("config:silent_ban", enabled ? "1" : "0");
  invalidateConfig(env, "silent_ban");
}

// 封禁并记录时间、原因与原文，供 /banned <ID> 查看。
// 已有封禁记录时保留最初那条（最初为什么被封最有参考价值），
// 不被后续手动封禁/关话题覆盖。KV ban: 低频同步保回滚与名单，
// D1 user_state.banned 为热路径判定依据。
async function banUser(userId, info, env, state = null) {
  await env.BOT_DATA.put(`ban:${userId}`, "1");
  const existing = await env.BOT_DATA.get(`ban_info:${userId}`);
  if (!existing) {
    await env.BOT_DATA.put(`ban_info:${userId}`, JSON.stringify({
      time: Date.now(),
      reason: String(info?.reason || "未记录"),
      text: String(info?.text || ""),
      source: String(info?.source || "")
    }));
  }
  await updateUserState(env, userId, { banned: true }, state);
  if (state) state.banned = true;
}

async function clearAppeal(env,userId,state=null) {
  await setAppealState(env,userId,null,state);
  const old = await getAppeal(userId,env);
  if (old && ["pending","rejected"].includes(old.status))
    await saveAppeal(userId,{...old,status:"cleared",decidedAt:Date.now()},env);
}

async function unbanUser(userId, env, state = null) {
  const current = state || await loadUserState(env,userId);
  if (current?.topicClosed && current.topicThreadId) {
    try {
      await tg("reopenForumTopic",{chat_id:adminChatId(env),message_thread_id:Number(current.topicThreadId)},env);
    } catch(e) { if (!/NOT_MODIFIED|not modified|not found|TOPIC_NOT_MODIFIED/i.test(e.message)) throw e; }
  }
  await clearAppeal(env,userId,state);
  await env.BOT_DATA.delete(`ban:${userId}`);
  await env.BOT_DATA.delete(`ban_info:${userId}`);
  await env.BOT_DATA.delete(`topic_closed:${userId}`);
  await env.BOT_DATA.put(`aswhite:${userId}`, "1");
  await updateUserState(env, userId,
    { banned: false, topicClosed: false, aswhite: true }, state);
  if (state) {
    state.banned = false;
    state.topicClosed = false;
    state.aswhite = true;
  }
}

async function getBanInfo(userId, env) {
  const raw = await env.BOT_DATA.get(`ban_info:${userId}`);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}


// ---------- 默认屏蔽词 ----------
// 内置默认词表：新部署首次启动时自动写入并通知管理员一次，
// 之后完全由管理员用 /addword、/delword 维护，升级不会覆盖。
const DEFAULT_BLOCKED_WORDS = [
  "刷单返利", "兼职日结", "博彩下注", "裸聊", "稳赚不赔",
  "贷款秒下", "加群领红包", "有码来收钱一天", "新人", "购买广告",
  "快搜", "极搜", "独享", "跨境", "租赁", "营销", "trx",
  "操你妈", "你妈", "澳门新葡京", "代收", "代付", "行业",
  "项目交流", "全网", "引流", "sokwkf4bot", "虚拟"
];

async function ensureDefaultWords(env) {
  try {
    if ((await env.BOT_DATA.get("config:defaults_seeded")) === "1") return;
    const existing = await env.BOT_DATA.get("config:blocked_words");
    await env.BOT_DATA.put("config:defaults_seeded", "1");
    if (existing !== null) return;
    await env.BOT_DATA.put("config:blocked_words", JSON.stringify(DEFAULT_BLOCKED_WORDS));
    invalidateConfig(env, "blocked_words");
    await tg("sendMessage", {
      chat_id: adminChatId(env),
      text: [
        `📚 已配置默认屏蔽词（共 ${DEFAULT_BLOCKED_WORDS.length} 个），关键词过滤默认开启，命中即封禁。`,
        "",
        "私聊机器人发送 /words 查看当前屏蔽词，/addword 关键词 添加，/delword 关键词 删除，可按需自定义修改。",
        "反广告平台拦截默认标准强度，发送 /antispam 可调整。"
      ].join("\n")
    }, env);
  } catch (e) {
    console.error("ensureDefaultWords failed:", e?.message || String(e));
  }
}

// ---------- 反广告平台拦截 ----------
// 平台：Combot CAS（需 CAS_API_KEY 环境变量）+ LOLS（免密钥托底）
// + 神膠 GKY（gmeow.cc 公开查询页，无官方 API，解析页面判定，
// 页面改版或查不了时 fail-open 不拦人）。
// 强度：off 关闭 / loose 宽松（单标记只提醒、双标记才封）/
// standard 标准（任一标记即静默封禁+一次申诉机会，只查新用户）/
// strict 严格（标准 + 已验证老用户复查）。
// 查询缓存与申诉记录存 D1（BOT_DB 必填绑定），不再写 KV；
// 升级前写在 KV 的旧缓存/申诉只读迁移，不再更新。
const ANTISPAM_LEVELS = [
  { key: "off", label: "关闭", desc: "不查反广告平台" },
  { key: "loose", label: "宽松", desc: "单平台标记只在话题提醒，两个平台标记才封禁" },
  { key: "standard", label: "标准", desc: "任一平台标记即静默封禁，给一次申诉机会（只查新用户）" },
  { key: "strict", label: "严格", desc: "任一平台标记即封禁，已验证老用户也复查" }
];

async function getAntispamLevel(env) {
  return cachedConfig(env, "antispam_level", async () => {
    const value = await env.BOT_DATA.get("config:antispam_level");
    return ANTISPAM_LEVELS.some(level => level.key === value) ? value : "standard";
  });
}

function antispamLevelLabel(key) {
  return ANTISPAM_LEVELS.find(level => level.key === key)?.label || "标准";
}

let d1Ready = false;
async function ensureD1(env) {
  if (!useD1Sync(env)) return false;
  if (d1Ready) return true;
  try {
    await env.BOT_DB.batch([
      env.BOT_DB.prepare(
        "CREATE TABLE IF NOT EXISTS antispam_cache (" +
        "user_id TEXT NOT NULL, platform TEXT NOT NULL, banned INTEGER NOT NULL, " +
        "checked_at INTEGER NOT NULL, PRIMARY KEY (user_id, platform))"
      ),
      env.BOT_DB.prepare(
        "CREATE TABLE IF NOT EXISTS appeals (" +
        "user_id TEXT PRIMARY KEY, status TEXT NOT NULL, platforms TEXT NOT NULL DEFAULT '', " +
        "explanation TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, decided_at INTEGER)"
      ),
      env.BOT_DB.prepare(
        "CREATE TABLE IF NOT EXISTS hot_kv (" +
        "key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER)"
      ),
      env.BOT_DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_hot_kv_expires ON hot_kv (expires_at)"
      ),
      env.BOT_DB.prepare(
        "CREATE TABLE IF NOT EXISTS user_state (" +
        "user_id TEXT PRIMARY KEY, profile TEXT, username TEXT, " +
        "verified INTEGER NOT NULL DEFAULT 0, banned INTEGER NOT NULL DEFAULT 0, " +
        "topic_closed INTEGER NOT NULL DEFAULT 0, topic_thread_id INTEGER, " +
        "muted_until INTEGER NOT NULL DEFAULT 0, appeal_state TEXT, " +
        "appeal_state_expires_at INTEGER, aswhite INTEGER NOT NULL DEFAULT 0, " +
        "kv_backfilled INTEGER NOT NULL DEFAULT 0, updated_at INTEGER)"
      ),
      env.BOT_DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_user_state_username ON user_state (username)"
      ),
      env.BOT_DB.prepare(
        "CREATE INDEX IF NOT EXISTS idx_user_state_topic ON user_state (topic_thread_id)"
      )
    ]);
    d1Ready = true;
    return true;
  } catch (e) {
    console.error("ensureD1 failed:", e?.message || String(e));
    return false;
  }
}

// 缓存读：未标记 7 天、标记 30 天内有效；过期或无缓存返回 null。
async function antispamCacheGet(userId, platform, env) {
  const fresh = (banned, checkedAt) => {
    const ttl = banned ? 30 * 24 * 3600 * 1000 : 7 * 24 * 3600 * 1000;
    return Date.now() - checkedAt < ttl ? banned : null;
  };
  if (await ensureD1(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT banned, checked_at FROM antispam_cache WHERE user_id = ? AND platform = ?"
      ).bind(String(userId), platform).first();
      if (row) return fresh(row.banned === 1, Number(row.checked_at));
      return null;
    } catch (e) {
      console.error("antispam D1 cache read failed:", e?.message || String(e));
    }
  }
  try {
    const raw = await env.BOT_DATA.get(`ascache:${platform}:${userId}`);
    if (!raw) return null;
    const value = JSON.parse(raw);
    return fresh(value.banned === true, Number(value.at) || 0);
  } catch {
    return null;
  }
}

async function antispamCachePut(userId, platform, banned, env) {
  if (await ensureD1(env)) {
    try {
      await env.BOT_DB.prepare(
        "INSERT INTO antispam_cache (user_id, platform, banned, checked_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT(user_id, platform) DO UPDATE SET banned = excluded.banned, checked_at = excluded.checked_at"
      ).bind(String(userId), platform, banned ? 1 : 0, Date.now()).run();
      return;
    } catch (e) {
      console.error("antispam D1 cache write failed:", e?.message || String(e));
    }
  }
  // D1 写失败直接放弃缓存，下次重新查平台；不退回 KV 写。
}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 3000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok) return null;
    return await response.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 单平台查询：返回 true=被标记 / false=干净 / null=查不了
// （未配置密钥、接口故障、超时）。查不了不拦人，避免平台故障误封。
async function checkPlatform(userId, platform, env) {
  const cached = await antispamCacheGet(userId, platform, env);
  if (cached !== null) return cached;
  let banned = null;
  if (platform === "lols") {
    const data = await fetchJsonWithTimeout(`https://api.lols.bot/account?id=${userId}`);
    if (data && data.ok === true && typeof data.banned === "boolean") banned = data.banned;
  } else if (platform === "gky") {
    // 神膠没有公开 API，用其公开查询页判定：有封锁记录的页面含
    // "Recorded Date"，无记录含 "has no ban record"；两者都
    // 匹配不到（页面改版/被拦截）返回 null 放行，不误封。
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const response = await fetch(
        `https://gkybot.gmeow.cc/banlist?tgid=${userId}`,
        { headers: { accept: "text/html" }, signal: controller.signal }
      ).finally(() => clearTimeout(timer));
      if (response.ok) {
        const html = await response.text();
        if (html.includes("has no ban record")) banned = false;
        else if (html.includes("Recorded Date") && html.includes(String(userId))) banned = true;
      }
    } catch {}
  } else if (platform === "cas") {
    if (!env.CAS_API_KEY) return null;
    const data = await fetchJsonWithTimeout(
      `https://api.cas.chat/check?user_id=${userId}`,
      { headers: { authorization: `Bearer ${env.CAS_API_KEY}` } }
    );
    if (data && data.ok === true) banned = true;
    else if (data && data.ok === false && /not found/i.test(String(data.description || ""))) banned = false;
  }
  if (banned !== null) await antispamCachePut(userId, platform, banned, env);
  return banned;
}

// 综合判定：{ action: "pass" | "warn" | "ban", platforms: ["Combot CAS", ...] }
async function evaluateAntispam(userId, env, state = null) {
  const level = await getAntispamLevel(env);
  if (level === "off") return { action: "pass", platforms: [], level };
  const aswhite = state ? state.aswhite
    : (await env.BOT_DATA.get(`aswhite:${userId}`)) === "1";
  if (aswhite) {
    return { action: "pass", platforms: [], level };
  }
  const [cas, lols, gky] = await Promise.all([
    checkPlatform(userId, "cas", env),
    checkPlatform(userId, "lols", env),
    checkPlatform(userId, "gky", env)
  ]);
  const platforms = [];
  if (cas === true) platforms.push("Combot CAS");
  if (lols === true) platforms.push("LOLS");
  if (gky === true) platforms.push("神膠 GKY");
  if (platforms.length === 0) return { action: "pass", platforms, level };
  if (level === "loose" && platforms.length < 2) {
    return { action: "warn", platforms, level };
  }
  return { action: "ban", platforms, level };
}

// 申诉记录读写：存 D1；旧 KV 记录只读迁移。
// status: pending（已提交待审核）/ approved / rejected；无记录返回 null。
async function getAppeal(userId, env) {
  if (await ensureD1(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT status, platforms, explanation, created_at FROM appeals WHERE user_id = ?"
      ).bind(String(userId)).first();
      return row ? {
        status: row.status, platforms: row.platforms,
        explanation: row.explanation, createdAt: Number(row.created_at)
      } : null;
    } catch (e) {
      console.error("appeal D1 read failed:", e?.message || String(e));
    }
  }
  try {
    const raw = await env.BOT_DATA.get(`appeal:${userId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function saveAppeal(userId, appeal, env) {
  if (await ensureD1(env)) {
    try {
      await env.BOT_DB.prepare(
        "INSERT INTO appeals (user_id, status, platforms, explanation, created_at, decided_at) " +
        "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET " +
        "status = excluded.status, platforms = excluded.platforms, " +
        "explanation = excluded.explanation, created_at = excluded.created_at, decided_at = excluded.decided_at"
      ).bind(String(userId), appeal.status, appeal.platforms || "",
        appeal.explanation || "", appeal.createdAt || Date.now(),
        appeal.decidedAt || null).run();
      return;
    } catch (e) {
      console.error("appeal D1 write failed:", e?.message || String(e));
    }
  }
  // D1 写失败抛错给调用方，不退回 KV 写。
  throw new Error("appeal D1 write failed");
}

// 命中标记静默封禁：不建话题、管理群不提醒；通知用户原因并
// 给一次申诉入口。申诉已用过（待审核/被驳回）则只回状态。
async function antispamBan(message, platforms, env, state = null) {
  const userId = String(message.from.id);
  await saveProfile(message.from, env, state);
  await banUser(userId, {
    reason: `被反广告平台标记（${platforms.join("、")}）`,
    text: message.text || message.caption || "",
    source: "antispam"
  }, env, state);
  await hotDelete(env, `vhold:${routingScope(env)}:${userId}`);
  await logIntercept(message,env,"反广告平台 · "+platforms.join("、"));
  await notifyBan(env,userId,message.from.language_code);
}

// 屏蔽词预设组（分组参考 rose-panel-bot 的预设，MIT）：
// 在 /antispam 面板里按组勾选启用/停用，启用把整组词加入
// 屏蔽词表，停用把整组词移出；组内词全在表里视为已启用。
const KEYWORD_PRESET_GROUPS = [
  { id: "crypto", label: "💰 币圈投资",
    keywords: ["USDT", "USDT返利", "稳赚不赔", "带单", "合约喊单", "空投领取"] },
  { id: "tg_ads", label: "📣 TG 群发广告",
    keywords: ["购买广告", "退订广告", "拉新活动", "流量价格", "协议号", "代发广告"] },
  { id: "gambling", label: "🎰 博彩",
    keywords: ["菠菜", "博彩", "彩票计划", "百家乐", "充值返水"] },
  { id: "parttime", label: "💼 兼职刷单",
    keywords: ["日结兼职", "刷单", "点赞赚钱", "手机兼职", "宝妈兼职"] },
  { id: "promo", label: "📢 引流推广",
    keywords: ["加微信领取", "免费送粉", "互粉", "涨粉"] },
  { id: "adult", label: "🔞 色情",
    keywords: ["约炮", "同城约", "福利视频", "裸聊"] },
  { id: "english", label: "🌐 英文广告",
    keywords: ["earn money fast", "crypto signal", "investment opportunity", "forex signal"] }
];

function keywordGroupEnabled(group, words) {
  const lower = new Set(words.map(word => String(word).toLowerCase()));
  return group.keywords.every(word => lower.has(word.toLowerCase()));
}

// /antispam 面板：拦截强度档位 + 平台/存储状态 + 屏蔽词预设组勾选。
async function buildAntispamPanel(env) {
  const level = await getAntispamLevel(env);
  const words = await getWords(env);
  const lines = [
    "🛡 反广告平台拦截",
    "",
    `当前强度：${antispamLevelLabel(level)}`,
    "LOLS：免密钥，已启用" + (env.CAS_API_KEY ? "" : "（托底）"),
    "神膠 GKY：公开查询页，已启用",
    `Combot CAS：${env.CAS_API_KEY ? "已配置密钥，已启用" : "未配置密钥（CAS_API_KEY），未启用"}`,
    `数据存储：D1 数据库（必填）`,
    "",
    ...ANTISPAM_LEVELS.map(item =>
      `${item.key === level ? "✅" : "▫️"} ${item.label}：${item.desc}`),
    "",
    `📚 屏蔽词预设组（当前词表共 ${words.length} 个，点按钮勾选启用/停用）：`
  ];
  const buttons = ANTISPAM_LEVELS.map(item => [{
    text: `${item.key === level ? "✅ " : ""}${item.label}`,
    callback_data: `antispam:${item.key}`
  }]);
  for (let i = 0; i < KEYWORD_PRESET_GROUPS.length; i += 2) {
    buttons.push(KEYWORD_PRESET_GROUPS.slice(i, i + 2).map(group => ({
      text: `${keywordGroupEnabled(group, words) ? "✅" : "▫️"} ${group.label}`,
      callback_data: `kwgroup:${group.id}`
    })));
  }
  return { text: lines.join("\n"), replyMarkup: { inline_keyboard: buttons } };
}

// 表情回应同步：一方在原消息上点/取消表情，另一侧副本同步。
// 回应显示为机器人点的（Bot API 限制）；付费回应不同步，
// 自定义表情点不了时退回只同步普通表情，仍失败就静默跳过。
async function handleMessageReaction(reaction, env) {
  try {
    if (!reaction || reaction.user?.is_bot) return;
    const chatId = reaction.chat?.id;
    const messageId = reaction.message_id;
    if (!chatId || !messageId) return;
    if (reaction.chat.type==="private" && await privateRole(chatId,env)!==false) return;
    if (reaction.chat.type==="private" && !await canSync(String(chatId),env)) return;
    const target = await resolveReplyTarget(env, chatId, messageId);
    if (!target) return;
    const reactions = (reaction.new_reaction || [])
      .filter(item => item && (item.type === "emoji" || item.type === "custom_emoji"))
      .map(item => item.type === "emoji"
        ? { type: "emoji", emoji: item.emoji }
        : { type: "custom_emoji", custom_emoji_id: item.custom_emoji_id });
    try {
      await tg("setMessageReaction", {
        chat_id: target.c, message_id: target.m, reaction: reactions, is_big: false
      }, env);
    } catch {
      const standardOnly = reactions.filter(item => item.type === "emoji");
      if (standardOnly.length !== reactions.length) {
        await tg("setMessageReaction", {
          chat_id: target.c, message_id: target.m, reaction: standardOnly, is_big: false
        }, env).catch(() => {});
      }
    }
  } catch (e) {
    console.error("reaction sync failed:", e?.message || String(e));
  }
}

// 封禁时间统一按 UTC+8 显示。
function formatBanTime(time) {
  const ms = Number(time);
  if (!Number.isFinite(ms) || ms <= 0) return "无记录";
  const d = new Date(ms + 8 * 3600 * 1000);
  const pad = n => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}（UTC+8）`;
}

const BANNED_PAGE_SIZE = 20;

// 封禁名单一页：按封禁时间从新到旧排，没有记录的旧封禁排在
// 最后（按 ID 从大到小）。返回文本与翻页按钮（只有一页时无按钮）。
async function buildBannedListPage(page, env) {
  const ids = [];
  let cursor;
  do {
    const listed = await env.BOT_DATA.list({
      prefix: "ban:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });
    for (const item of listed.keys) ids.push(item.name.slice(4));
    cursor = listed.list_complete ? null : listed.cursor;
  } while (cursor);

  if (!ids.length) {
    return { text: "目前没有封禁用户。", replyMarkup: null };
  }

  const times = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const infos = await Promise.all(chunk.map(id => getBanInfo(id, env)));
    chunk.forEach((id, index) => times.set(id, Number(infos[index]?.time) || 0));
  }
  ids.sort((a, b) => (times.get(b) - times.get(a)) || (Number(b) - Number(a)));

  const totalPages = Math.ceil(ids.length / BANNED_PAGE_SIZE);
  const current = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const start = (current - 1) * BANNED_PAGE_SIZE;
  const lines = ids.slice(start, start + BANNED_PAGE_SIZE)
    .map((id, index) => `${start + index + 1}. ${id}`);
  const text = [
    `🚫 封禁名单（共 ${ids.length} 人，第 ${current}/${totalPages} 页）`,
    ...lines,
    "",
    "查看详情：/banned 用户ID 或 @用户名"
  ].join("\n");

  let replyMarkup = null;
  if (totalPages > 1) {
    const buttons = [];
    if (current > 1) buttons.push({ text: "⬅️ 上一页", callback_data: `banned:${current - 1}` });
    if (current < totalPages) buttons.push({ text: "下一页 ➡️", callback_data: `banned:${current + 1}` });
    replyMarkup = { inline_keyboard: [buttons] };
  }
  return { text, replyMarkup };
}

function formatDuration(ms) {
  if (ms % 86400000 === 0) return `${ms / 86400000}天`;
  if (ms % 3600000 === 0) return `${ms / 3600000}小时`;
  if (ms % 60000 === 0) return `${ms / 60000}分钟`;
  return `${Math.round(ms / 1000)}秒`;
}

function parseDuration(value) {
  const match = String(value || "").match(/^(\d+)(s|m|h|d)$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount < 1) return null;
  const unit = match[2].toLowerCase();
  const multiplier = unit === "s" ? 1000 :
    unit === "m" ? 60000 :
    unit === "h" ? 3600000 : 86400000;
  const ms = amount * multiplier;
  if (!Number.isSafeInteger(ms) || ms > 30 * 86400000) return null;
  return ms;
}

// ---------- 刷屏禁言（按消息条数：窗口内发够次数就禁言） ----------
// 刷屏禁言看「发消息
// 条数」。配置存 config:spam（默认关闭，窗口 1 分钟 / 5 条 / 禁言
// 10 分钟）；muteMs = 0 表示永久禁言。计数存 spam:<userId>（时间戳
// 数组，滑窗修剪），禁言状态存 muted:<userId>（"perm" 或到期时间）。
// 禁言期间的消息在 handleMessage 里静默丢弃：不转发、不回复。
async function getSpamConfig(env) {
  const config = await cachedConfig(env, "spam", async () => {
    const raw = await env.BOT_DATA.get("config:spam");
    if (!raw) {
      return { enabled: false, windowMs: 60 * 1000, threshold: 5, muteMs: 10 * 60 * 1000 };
    }
    try {
      const value = JSON.parse(raw);
      return {
        enabled: value.enabled === true,
        windowMs: Number(value.windowMs) > 0 ? Number(value.windowMs) : 60 * 1000,
        threshold: Number(value.threshold) > 0 ? Math.floor(Number(value.threshold)) : 5,
        muteMs: Number(value.muteMs) >= 0 ? Number(value.muteMs) : 10 * 60 * 1000
      };
    } catch {
      return { enabled: false, windowMs: 60 * 1000, threshold: 5, muteMs: 10 * 60 * 1000 };
    }
  });
  return { ...config };
}

async function saveSpamConfig(config, env) {
  await env.BOT_DATA.put("config:spam", JSON.stringify(config));
  invalidateConfig(env, "spam");
}

async function isMuted(userId, env, state = null) {
  if (state || useD1Sync(env)) {
    const loaded = state || await loadUserState(env, userId);
    if (loaded) {
      const until = Number(loaded.mutedUntil) || 0;
      if (until === -1 || until > Date.now()) return true;
      if (until !== 0) {
        await updateUserState(env, userId, { mutedUntil: 0 }, loaded);
        try {
          await env.BOT_DATA.delete(`muted:${userId}`);
        } catch {}
      }
      return false;
    }
  }
  const raw = await env.BOT_DATA.get(`muted:${userId}`);
  if (!raw) return false;
  if (raw === "perm") return true;
  const until = Number(raw);
  if (Number.isFinite(until) && until > Date.now()) return true;
  await env.BOT_DATA.delete(`muted:${userId}`);
  return false;
}

async function setMute(userId, muteMs, env, state = null) {
  const mutedUntil = !muteMs || muteMs <= 0 ? -1 : Date.now() + muteMs;
  await updateUserState(env, userId, { mutedUntil }, state);
  if (state) state.mutedUntil = mutedUntil;
  // 低频同步一份到 KV 保回滚（只在触发禁言时写一次）。
  try {
    if (mutedUntil === -1) {
      await env.BOT_DATA.put(`muted:${userId}`, "perm");
    } else {
      await env.BOT_DATA.put(`muted:${userId}`, String(mutedUntil), {
        expirationTtl: Math.ceil(muteMs / 1000) + 60
      });
    }
  } catch {}
}

async function clearSpamState(userId, env, state = null) {
  await hotDelete(env, `spam:${userId}`);
  await updateUserState(env, userId, { mutedUntil: 0 }, state);
  if (state) state.mutedUntil = 0;
  try {
    await env.BOT_DATA.delete(`muted:${userId}`);
  } catch {}
}

// 记录一条消息并判断是否触发禁言；触发时当场写入禁言状态并清零计数。
// 计数时间戳存 D1 hot_kv（spam:<userId>）。
async function recordSpamMessage(userId, env, state = null) {
  const config = await getSpamConfig(env);
  if (!config.enabled) return { enabled: false, count: 0, muted: false };

  const now = Date.now();
  const key = `spam:${userId}`;
  let stamps = [];
  const raw = await hotGet(env, key);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) stamps = parsed.map(Number).filter(Number.isFinite);
    } catch {
      stamps = [];
    }
  }

  const cutoff = now - config.windowMs;
  stamps = stamps.filter(time => time >= cutoff && time <= now);
  stamps.push(now);

  if (stamps.length >= config.threshold) {
    await setMute(userId, config.muteMs, env, state);
    await hotDelete(env, key);
    return { enabled: true, count: stamps.length, muted: true, config };
  }

  const ttl = Math.max(60, Math.ceil(config.windowMs / 1000) + 60);
  await hotPut(env, key, JSON.stringify(stamps), ttl);
  return { enabled: true, count: stamps.length, muted: false, config };
}

async function resolveUserId(target, env) {
  const value = String(target || "").trim();
  if (/^\d+$/.test(value)) return value;

  const username = value.replace(/^@/, "").toLowerCase();
  if (!/^[a-z0-9_]{5,32}$/i.test(username)) return null;

  // D1 用户名索引优先，再走 KV 索引/旧资料扫描兜底。
  if (await d1Available(env)) {
    try {
      const row = await env.BOT_DB.prepare(
        "SELECT user_id FROM user_state WHERE username = ? " +
        "ORDER BY updated_at DESC LIMIT 1"
      ).bind(username).first();
      if (row?.user_id && /^\d+$/.test(String(row.user_id))) {
        return String(row.user_id);
      }
    } catch (e) {
      console.error("resolveUserId D1 failed:", e?.message || String(e));
    }
  }

  const indexed = await env.BOT_DATA.get(`username:${username}`);
  if (indexed && /^\d+$/.test(indexed)) return indexed;

  // 兼容原项目旧 KV：没有 username 索引时，从已保存的用户资料中查找。
  let cursor;
  do {
    const page = await env.BOT_DATA.list({
      prefix: "profile:",
      limit: 1000,
      ...(cursor ? { cursor } : {})
    });

    for (const item of page.keys) {
      const raw = await env.BOT_DATA.get(item.name);
      if (!raw) continue;
      try {
        const profile = JSON.parse(raw);
        if (String(profile.username || "").toLowerCase() === username) {
          const id = String(profile.id || item.name.slice("profile:".length));
          if (/^\d+$/.test(id)) {
            await env.BOT_DATA.put(`username:${username}`, id);
            await updateUserState(env, id, { profile, username });
            return id;
          }
        }
      } catch {
        // 跳过损坏的旧资料。
      }
    }

    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);

  return null;
}

// A failed permission lookup must never send a settings message to a forum.
async function privateRole(id,env) {
  if (isOwner(id,env)) return true;
  if (!id) return null;
  try {
    const member=await tg("getChatMember",{chat_id:adminChatId(env),user_id:id},env);
    if (["creator","administrator"].includes(member?.status)) return true;
    if (["member","restricted","left","kicked"].includes(member?.status)) return false;
  } catch {}
  try {
    const list=await tg("getChatAdministrators",{chat_id:adminChatId(env)},env);
    if (Array.isArray(list) && list.length) return list.some(m=>m.user?.id===Number(id));
  } catch {}
  return null;
}

async function isGroupAdmin(message, env) {
  return !message.sender_chat && isOwner(message.from?.id,env);
}

// 消息编辑同步：转发时记录「原消息 <-> 机器人副本」的双向对应关系。
// Telegram 允许编辑的窗口约 48 小时，对应关系存 3 天自动过期
// （D1 hot_kv 优先，无 D1 写 KV，读取 D1 未命中兜底查 KV）。
// 删除消息 Telegram 不通知机器人，无法同步，能同步的只有编辑。
const EMAP_TTL_SECONDS = 3 * 24 * 3600;

// Resolve a message being replied to (by its id in fromChatId) to the
// counterpart copy recorded in emap, or null when there is no mapping
// (info card, bot message, or a message older than the 3-day emap TTL).
// emap 存 D1 hot_kv；未命中兜底查 KV（部署前 3 天内的旧映射）。
async function resolveReplyTarget(env, fromChatId, repliedMessageId) {
  if (!fromChatId || !repliedMessageId) return null;
  try {
    const raw = await hotGet(env, `emap:${routingScope(env)}:${fromChatId}:${repliedMessageId}`);
    if (!raw) return null;
    const target = JSON.parse(raw);
    if (target && target.c && target.m && (Number(fromChatId)===adminChatId(env) || Number(target.c)===adminChatId(env))) return target;
  } catch {
    return null;
  }
  return null;
}

async function linkMessages(env, aChatId, aMessageId, bChatId, bMessageId) {
  if (!aChatId || !aMessageId || !bChatId || !bMessageId) return;
  const expiresAt = Date.now() + EMAP_TTL_SECONDS * 1000;
  const rows = [
    [`emap:${routingScope(env)}:${aChatId}:${aMessageId}`, JSON.stringify({ c: bChatId, m: bMessageId })],
    [`emap:${routingScope(env)}:${bChatId}:${bMessageId}`, JSON.stringify({ c: aChatId, m: aMessageId })]
  ];
  if (await d1Available(env)) {
    try {
      await env.BOT_DB.batch(rows.map(([key, value]) =>
        env.BOT_DB.prepare(
          "INSERT INTO hot_kv (key, value, expires_at) VALUES (?, ?, ?) " +
          "ON CONFLICT(key) DO UPDATE SET value = excluded.value, " +
          "expires_at = excluded.expires_at"
        ).bind(key, value, expiresAt)));
      await maybeCleanupHotKv(env);
      return;
    } catch (error) {
      // D1 写失败兜底写 KV，编辑同步不丢。
      console.error("linkMessages D1 failed, fallback KV:",
        error?.message || String(error));
    }
  }
  try {
    for (const [key, value] of rows) {
      await env.BOT_DATA.put(key, value, { expirationTtl: EMAP_TTL_SECONDS });
    }
  } catch (error) {
    // 对应关系写入失败只影响该条消息的编辑同步，不影响转发本身。
    console.error("linkMessages failed:", error?.message || String(error));
  }
}

function buildInputMedia(message) {
  const withCaption = media => {
    if (typeof message.caption === "string") media.caption = message.caption;
    if (message.caption_entities) media.caption_entities = message.caption_entities;
    return media;
  };
  if (Array.isArray(message.photo) && message.photo.length) {
    return withCaption({ type: "photo", media: message.photo[message.photo.length - 1].file_id });
  }
  if (message.video?.file_id) return withCaption({ type: "video", media: message.video.file_id });
  if (message.animation?.file_id) return withCaption({ type: "animation", media: message.animation.file_id });
  if (message.document?.file_id) return withCaption({ type: "document", media: message.document.file_id });
  if (message.audio?.file_id) return withCaption({ type: "audio", media: message.audio.file_id });
  return null;
}

async function handleEditedMessage(edited, env) {
  if (!edited || !edited.chat || !edited.message_id) return;

  // 忽略机器人自己发出的编辑（包括本同步刚改过的副本），避免来回触发。
  const botId = Number(String(env.BOT_TOKEN || "").split(":")[0]);
  if (edited.from && botId && edited.from.id === botId) return;

  if (edited.chat.type==="private" && await privateRole(edited.chat.id,env)!==false) return;
  if (edited.chat.type==="private" && !await canSync(String(edited.chat.id),env)) return;
  let target = await resolveReplyTarget(env, edited.chat.id, edited.message_id);
  if (!target) {
    // 对应关系在转发时写入；刚转发完一两秒内就编辑，KV 兜底路径
    // 可能撞上同步延迟，等 2 秒再查一次，避免漏同步。
    await new Promise(resolve => setTimeout(resolve, 2000));
    target = await resolveReplyTarget(env, edited.chat.id, edited.message_id);
  }
  if (!target) return;

  try {
    if (typeof edited.text === "string") {
      const body = { chat_id: target.c, message_id: target.m, text: edited.text };
      if (edited.entities) body.entities = edited.entities;
      await tg("editMessageText", body, env);
      return;
    }

    const media = buildInputMedia(edited);
    if (media) {
      await tg("editMessageMedia", { chat_id: target.c, message_id: target.m, media }, env);
      return;
    }

    if (typeof edited.caption === "string") {
      const body = { chat_id: target.c, message_id: target.m, caption: edited.caption };
      if (edited.caption_entities) body.caption_entities = edited.caption_entities;
      await tg("editMessageCaption", body, env);
    }
  } catch (error) {
    // 副本已被删除等情况会让编辑失败，记录后忽略，不影响其他消息。
    console.error("Edit sync failed:", error?.message || String(error));
  }
}

const VERIFY_PAGE_HTML = `<!DOCTYPE html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<title>真人验证</title>
<script src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body {
    margin: 0; padding: 20px 16px 28px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--tg-theme-bg-color, #ffffff);
    color: var(--tg-theme-text-color, #222222);
    text-align: center;
  }
  h1 { font-size: 20px; margin: 6px 0 4px; }
  .sub { margin: 0 0 16px; font-size: 14px; opacity: .72; }
  #stage {
    position: relative; width: 320px; max-width: 100%; aspect-ratio: 2 / 1;
    margin: 0 auto; border-radius: 12px; overflow: hidden;
    background: var(--tg-theme-secondary-bg-color, #f0f0f2);
    box-shadow: 0 2px 14px rgba(0,0,0,.18);
    touch-action: none; user-select: none; -webkit-user-select: none;
  }
  #bg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  #piece {
    position: absolute; width: 15%; aspect-ratio: 1 / 1; display: block;
    filter: drop-shadow(0 2px 5px rgba(0,0,0,.45)); pointer-events: none;
  }
  #track {
    position: relative; width: 320px; max-width: 100%; height: 46px;
    margin: 18px auto 4px; border-radius: 23px;
    background: var(--tg-theme-secondary-bg-color, #f0f0f2);
    box-shadow: inset 0 1px 4px rgba(0,0,0,.15);
    touch-action: none; user-select: none; -webkit-user-select: none;
  }
  #trackHint {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    font-size: 13px; opacity: .45; pointer-events: none;
  }
  #handle {
    position: absolute; top: 3px; left: 0; width: 58px; height: 40px; border-radius: 20px;
    background: var(--tg-theme-button-color, #2481cc);
    color: var(--tg-theme-button-text-color, #ffffff);
    display: flex; align-items: center; justify-content: center;
    font-size: 19px; cursor: grab; box-shadow: 0 2px 8px rgba(0,0,0,.3);
  }
  #status { min-height: 22px; margin: 12px 0 6px; font-size: 15px; }
  #status.err { color: #d33; }
  #status.ok { color: #2a9d3a; font-weight: 600; }
  .linkbtn {
    border: none; background: none; font-size: 14px; cursor: pointer;
    color: var(--tg-theme-link-color, #2481cc); padding: 8px 12px;
  }
  .linkbtn:disabled { opacity: .4; cursor: default; }
</style>
</head>
<body>
  <h1>🧩 真人验证</h1>
  <p class="sub">拖动滑块，把拼图块对准图中的缺口</p>
  <div id="sliderBox">
    <div id="stage"><img id="bg" alt=""><img id="piece" alt=""></div>
    <div id="track"><div id="trackHint">拖动滑块完成拼图</div><div id="handle">⇆</div></div>
  </div>
  <p id="status">加载中…</p>
  <button id="refresh" class="linkbtn" type="button">换一张</button>
  <button id="toQuiz" class="linkbtn" type="button">遇到问题？改用答题验证</button>
<script>
(function () {
  var tg = window.Telegram && window.Telegram.WebApp;
  var userLanguage = tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.language_code;
  if (userLanguage) {
    var locationUrl = new URL(window.location.href);
    var lang = userLanguage.toLowerCase().replaceAll("_","-");
    if (/^zh-(tw|mo|hk|hant)/.test(lang)) lang="zh-hant";
    else lang=lang.split("-")[0];
    if (!["zh","zh-hant","en","ja","ko","ru","es","fr","de","pt","ar","vi"].includes(lang)) lang="en";
    if (locationUrl.searchParams.get("lang")!==lang) {
      locationUrl.searchParams.set("lang",lang);
      window.location.replace(locationUrl.href);
      return;
    }
  }
  var initData = tg ? (tg.initData || "") : "";
  var stage = document.getElementById("stage");
  var bg = document.getElementById("bg");
  var piece = document.getElementById("piece");
  var track = document.getElementById("track");
  var handle = document.getElementById("handle");
  var status = document.getElementById("status");
  var refreshBtn = document.getElementById("refresh");
  var toQuizBtn = document.getElementById("toQuiz");
  var S = null; // { nonce, w, h, piece, py }
  var dragT = 0, dragging = false, busy = false;

  function setStatus(text, cls) {
    status.textContent = text;
    status.className = cls || "";
  }
  function layout() {
    if (!S) return;
    var stageW = stage.clientWidth;
    var scale = stageW / S.w;
    piece.style.top = (S.py * scale) + "px";
    piece.style.left = (dragT * (S.w - S.piece) * scale) + "px";
    var trackW = track.clientWidth;
    handle.style.left = (dragT * (trackW - handle.offsetWidth)) + "px";
  }
  function loadChallenge() {
    busy = true; refreshBtn.disabled = true;
    setStatus("加载中…");
    fetch("/verify/challenge", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: initData })
    }).then(function (r) { return r.json(); }).then(function (data) {
      busy = false; refreshBtn.disabled = false;
      if (!data || !data.ok) {
        if (data && data.error === "cooldown") {
          setStatus("错误次数过多，请 1 分钟后再试。", "err");
        }
        else if (data && data.error === "banned") setStatus("你目前无法使用此机器人。", "err");
        else setStatus("加载失败，请关闭后重试。", "err");
        return;
      }
      S = data; dragT = 0;
      bg.src = "/verify/img?nonce=" + S.nonce + "&part=bg";
      piece.src = "/verify/img?nonce=" + S.nonce + "&part=piece";
      layout();
      setStatus("拖动滑块，把拼图块对准缺口。");
    }).catch(function () {
      busy = false; refreshBtn.disabled = false;
      setStatus("网络错误，请重试。", "err");
    });
  }
  function submit() {
    if (!S || busy) return;
    busy = true;
    var x = Math.round(dragT * (S.w - S.piece));
    fetch("/verify/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: initData, nonce: S.nonce, x: x })
    }).then(function (r) { return r.json(); }).then(function (data) {
      busy = false;
      if (data && data.ok) {
        setStatus("✅ 验证通过！正在返回聊天…", "ok");
        if (tg) { try { tg.close(); } catch (e) {} }
        return;
      }
      if (data && data.error === "locked") {
        setStatus("滑块错误次数过多，请关闭页面改用答题验证，或 1 分钟后再试。", "err");
        S = null;
        return;
      }
      if (data && data.error === "expired") {
        setStatus("拼图已过期，已为你换一张。", "err");
        loadChallenge();
        return;
      }
      setStatus("位置不对，再试一次。", "err");
      dragT = 0; layout();
    }).catch(function () {
      busy = false;
      setStatus("网络错误，请重试。", "err");
    });
  }
  function pointerX(evt) {
    if (evt.touches && evt.touches.length) return evt.touches[0].clientX;
    return evt.clientX;
  }
  function onMove(evt) {
    if (!dragging || !S) return;
    var rect = track.getBoundingClientRect();
    var usable = rect.width - handle.offsetWidth;
    var t = (pointerX(evt) - rect.left - handle.offsetWidth / 2) / usable;
    dragT = Math.max(0, Math.min(1, t));
    layout();
    if (evt.cancelable) evt.preventDefault();
  }
  function onDown(evt) {
    if (!S || busy) return;
    dragging = true;
    onMove(evt);
    if (evt.cancelable) evt.preventDefault();
  }
  function onUp() {
    if (!dragging) return;
    dragging = false;
    submit();
  }
  [track, stage].forEach(function (el) {
    el.addEventListener("pointerdown", onDown);
  });
  window.addEventListener("pointermove", onMove, { passive: false });
  window.addEventListener("pointerup", onUp);
  window.addEventListener("resize", layout);
  refreshBtn.addEventListener("click", function () {
    if (busy) return;
    loadChallenge();
  });
  toQuizBtn.addEventListener("click", function () {
    if (busy) return;
    busy = true; toQuizBtn.disabled = true;
    setStatus("正在发送答题验证到聊天…");
    fetch("/verify/toquiz", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData: initData })
    }).then(function (r) { return r.json(); }).then(function (data) {
      busy = false; toQuizBtn.disabled = false;
      if (data && data.ok) {
        setStatus("✅ 已发送到聊天，返回聊天答题即可。", "ok");
        if (tg) { try { tg.close(); } catch (e) {} }
        return;
      }
      if (data && data.error === "cooldown") setStatus("错误次数过多，请 1 分钟后再试。", "err");
      else if (data && data.error === "banned") setStatus("你目前无法使用此机器人。", "err");
      else setStatus("发送失败，请重试。", "err");
    }).catch(function () {
      busy = false; toQuizBtn.disabled = false;
      setStatus("网络错误，请重试。", "err");
    });
  });

  if (tg) { try { tg.ready(); tg.expand(); } catch (e) {} }
  if (!initData) {
    setStatus("请从 Telegram 里打开本页完成验证。", "err");
    refreshBtn.disabled = true;
    toQuizBtn.disabled = true;
    return;
  }
  loadChallenge();
})();
</script>
</body>
</html>
`;
const SLIDER_COPY = {
  zh:["拖动滑块，把拼图块对准缺口","换一张","网络错误，请重试。","请从 Telegram 打开。"],
  "zh-hant":["拖動滑塊，對準拼圖缺口","換一張","網路錯誤，請重試。","請從 Telegram 開啟。"],
  en:["Drag the piece into the gap","New puzzle","Connection failed. Retry.","Open in Telegram."],
  ja:["ピースを空白に合わせてください","別の画像","接続エラー。再試行してください。","Telegram から開いてください。"],
  ko:["조각을 빈칸에 맞춰 주세요","새 퍼즐","연결 오류입니다. 다시 시도하세요.","Telegram에서 열어 주세요."],
  ru:["Перетащите фрагмент в вырез","Другой пазл","Ошибка сети. Повторите.","Откройте в Telegram."],
  es:["Arrastra la pieza al hueco","Cambiar","Error de conexión. Reintenta.","Abre desde Telegram."],
  fr:["Glissez la pièce dans le trou","Changer","Erreur réseau. Réessayez.","Ouvrez depuis Telegram."],
  de:["Ziehe das Teil in die Lücke","Neues Bild","Netzwerkfehler. Erneut versuchen.","In Telegram öffnen."],
  pt:["Arraste a peça até a lacuna","Trocar","Erro de conexão. Tente novamente.","Abra no Telegram."],
  ar:["اسحب القطعة إلى الفراغ","تغيير","خطأ في الاتصال. حاول مجددًا.","افتح من تيليجرام."],
  vi:["Kéo mảnh ghép vào chỗ trống","Đổi hình","Lỗi mạng. Hãy thử lại.","Mở từ Telegram."]
};
function localizedPage(url) {
  const code=uiLanguage(url.searchParams.get("lang"));
  const [drag,refresh,error,open]=SLIDER_COPY[code];
  const words = {
    "真人验证":tr(code,"slide"),"拖动滑块，把拼图块对准图中的缺口":drag,"拖动滑块完成拼图":"⇆",
    "拖动滑块，把拼图块对准缺口。":drag,"换一张":refresh,"加载中…":"…","遇到问题？改用答题验证":tr(code,"quiz"),
    "错误次数过多，请 1 分钟后再试。":tr(code,"wait"),"你目前无法使用此机器人。":tr(code,"blocked"),
    "加载失败，请关闭后重试。":error,"网络错误，请重试。":error,"✅ 验证通过！正在返回聊天…":"✅ "+tr(code,"done"),
    "滑块错误次数过多，请关闭页面改用答题验证，或 1 分钟后再试。":tr(code,"wait"),
    "拼图已过期，已为你换一张。":tr(code,"expired"),"位置不对，再试一次。":tr(code,"wrong"),
    "正在发送答题验证到聊天…":"…","✅ 已发送到聊天，返回聊天答题即可。":"✅ Telegram · "+tr(code,"quiz"),
    "发送失败，请重试。":error,"请从 Telegram 里打开本页完成验证。":open
  };
  let html=VERIFY_PAGE_HTML.replace('lang="zh"','lang="'+code+'"');
  if(url.searchParams.has("appeal")) html=html.replace('id="toQuiz"','id="toQuiz" style="display:none"');
  for (const [key,value] of Object.entries(words)) html=html.replaceAll(key,value);
  return html;
}
// ================= 私聊真人验证（滑动验证 / 答题验证） =================
// Unverified messages are discarded at ingress. Only /start may create a
// metadata-only pending card. No incoming payload is stored for later delivery.
// Verification prompts and challenges:
// vchal:<nonce> / vchal_user:<userId> / vquiz:<userId> / vcool:<userId>；
// verified 标记在 D1 user_state，并低频同步一份 KV verified:<userId>。

let selfOrigin = "";

async function isVerified(userId, env, state = null) {
  if (state) return Boolean(state.verified);
  const loaded = await loadUserState(env, userId);
  if (loaded) return Boolean(loaded.verified);
  return (await env.BOT_DATA.get(`verified:${userId}`)) === "1";
}

// 删除之前发出的验证消息（带滑动/答题按钮的提示、聊天答题题目），
// 避免用户验证通过后还留着旧按钮/旧题目重复点。消息 ID 分别存在
// vprompt_msgs:（提示）与 vquiz_msgs:（答题题目）。
async function deleteVerifyMessages(userId, env, keys, beforeTs = Infinity) {
  for (const key of keys) {
    let list = [];
    try {
      list = JSON.parse((await hotGet(env, `${key}:${userId}`)) || "[]");
    } catch {
      list = [];
    }
    if (!Array.isArray(list)) list = [];
    // 只删 beforeTs 之前发出的；之后新发的（如下一轮验证）保留。
    const targets = list.filter(item => item && item.chat_id && item.message_id &&
      (typeof item.ts !== "number" || item.ts <= beforeTs));
    const remaining = list.filter(item => !targets.includes(item));
    if (remaining.length === 0) {
      if (list.length > 0) await hotDelete(env, `${key}:${userId}`);
    } else if (targets.length > 0) {
      await hotPut(env, `${key}:${userId}`, JSON.stringify(remaining),
        7 * 24 * 3600);
    }
    for (const item of targets) {
      try {
        if (item.welcome) {
          if (beforeTs === Infinity) await tg("editMessageReplyMarkup",{chat_id:item.chat_id,message_id:item.message_id,reply_markup:{inline_keyboard:[]}},env);
        } else await tg("deleteMessage", { chat_id: item.chat_id, message_id: item.message_id }, env);
      } catch {}
    }
  }
}

async function deleteVerifyPrompts(userId, env, beforeTs = Infinity) {
  await deleteVerifyMessages(userId, env, ["vprompt_msgs", "vquiz_msgs"], beforeTs);
}

const VERIFY_FIRST = {
  zh:"这条消息未送达。请先完成验证，再重新发送。",
  "zh-hant":"這則訊息未送達。請先完成驗證，再重新傳送。",
  en:"Your message wasn’t delivered. Please verify first, then send it again.",
  ja:"メッセージは届いていません。認証後にもう一度送信してください。",
  ko:"메시지가 전달되지 않았습니다. 인증 후 다시 보내 주세요.",
  ru:"Сообщение не доставлено. Пройдите проверку и отправьте его ещё раз.",
  es:"El mensaje no se entregó. Verifícate y vuelve a enviarlo.",
  fr:"Message non transmis. Vérifiez votre identité puis renvoyez le message.",
  de:"Die Nachricht wurde nicht zugestellt. Bitte bestätige dich und sende sie erneut.",
  pt:"A mensagem não foi entregue. Conclua a verificação e envie novamente.",
  ar:"لم تُسلّم الرسالة. أكمل التحقق ثم أرسلها مجددًا.",
  vi:"Tin nhắn chưa được gửi. Hãy xác minh rồi gửi lại."
};
async function sendVerifyPrompt(message, env, force = false, discarded = false) {
  const userId = String(message.from.id);
  const now = Date.now();
  if (!force) {
    const last = Number((await hotGet(env, `vprompt:${userId}`)) || 0);
    if (now - last < 10 * 60 * 1000) {
      if (discarded && !await hotGet(env,"verify_notice:"+userId)) {
        await sendRich(env,userId,{text:VERIFY_FIRST[uiLanguage(message.from.language_code)]});
        await hotPut(env,"verify_notice:"+userId,"1",600);
      }
      return;
    }
  }

  const code = message.from.language_code;
  const sid=await sourceId(env,message.from.id);
  const item = {...await template(env,"welcome",code,false,sid)};
  const field = item.photo ? "caption" : "text";
  const hint = discarded ? {text:VERIFY_FIRST[uiLanguage(code)]} : await hotGet(env,"verify_hint_hidden")==="1" ? null : await template(env,"verify",code,false,sid);
  if (hint) {
    const original = item[field] || "";
    const combined = original ? original+"\n\n"+hint.text : hint.text;
    if (combined.length <= (item.photo ? 1024 : 4096)) {
      const entities = item.photo ? "caption_entities" : "entities";
      const offset = combined.length-hint.text.length;
      item[field] = combined;
      item[entities] = [...(item[entities]||[]),...(hint.entities||[]).map(e=>({...e,offset:e.offset+offset}))];
    }
  }
  await deleteVerifyPrompts(userId,env);
  const sent = await sendActionCard(env,userId,item,verificationButtons(code));
  if (sent?.message_id && await canChat(userId,env)) {
    await tg("deleteMessage",{chat_id:message.chat.id,message_id:sent.message_id},env).catch(()=>{});
    return;
  }
  if (sent?.message_id) {
    await hotPut(env,"vprompt:"+userId,String(now),3600);
    if (discarded) await hotPut(env,"verify_notice:"+userId,"1",600);
    else await hotDelete(env,"verify_notice:"+userId);
    await hotPut(env,"vprompt_msgs:"+userId,JSON.stringify([{
      chat_id:message.chat.id,message_id:sent.message_id,ts:Date.now(),welcome:true,photo:!!sent.photo,code
    }]),7*86400);
    if (await canChat(userId,env)) await deleteVerifyPrompts(userId,env);
  }
}

async function validateInitData(initData, botToken) {
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) return null;
    params.delete("hash");
    const checkString = [...params.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : 1))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const encoder = new TextEncoder();
    const secretKey = await crypto.subtle.importKey(
      "raw", encoder.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
    );
    const secretBytes = await crypto.subtle.sign("HMAC", secretKey, encoder.encode(botToken));
    const key = await crypto.subtle.importKey(
      "raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
    );
    const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(checkString));
    const hex = [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (hex !== hash) return null;
    const authDate = Number(params.get("auth_date") || 0);
    if (!authDate || Date.now() / 1000 - authDate > 3600) return null;
    const user = JSON.parse(params.get("user") || "null");
    if (!user || !user.id) return null;
    return user;
  } catch {
    return null;
  }
}

// ---------- 拼图图片生成（种子确定性渲染，Worker 本地出 PNG） ----------
const PUZZLE_W = 320;
const PUZZLE_H = 160;
const PIECE_SIZE = 48;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PUZZLE_PALETTES = [
  { top: [43, 72, 128], bottom: [122, 178, 224], accents: [[255, 183, 77], [129, 212, 250], [255, 138, 128], [179, 157, 217]] },
  { top: [27, 94, 79], bottom: [129, 199, 168], accents: [[255, 213, 79], [255, 138, 128], [144, 202, 249], [255, 255, 255]] },
  { top: [84, 52, 128], bottom: [186, 143, 216], accents: [[255, 171, 145], [128, 222, 234], [255, 241, 118], [255, 255, 255]] },
  { top: [146, 74, 42], bottom: [240, 178, 106], accents: [[129, 212, 250], [255, 255, 255], [179, 157, 217], [255, 110, 110]] }
];

function renderScene(seed) {
  const rnd = mulberry32(seed);
  const palette = PUZZLE_PALETTES[Math.floor(rnd() * PUZZLE_PALETTES.length)];
  const px = new Uint8Array(PUZZLE_W * PUZZLE_H * 4);
  for (let y = 0; y < PUZZLE_H; y++) {
    const t = y / (PUZZLE_H - 1);
    const r = Math.round(palette.top[0] + (palette.bottom[0] - palette.top[0]) * t);
    const g = Math.round(palette.top[1] + (palette.bottom[1] - palette.top[1]) * t);
    const b = Math.round(palette.top[2] + (palette.bottom[2] - palette.top[2]) * t);
    for (let x = 0; x < PUZZLE_W; x++) {
      const i = (y * PUZZLE_W + x) * 4;
      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255;
    }
  }
  const blend = (x, y, color, alpha) => {
    if (x < 0 || y < 0 || x >= PUZZLE_W || y >= PUZZLE_H) return;
    const i = (y * PUZZLE_W + x) * 4;
    px[i] = Math.round(px[i] * (1 - alpha) + color[0] * alpha);
    px[i + 1] = Math.round(px[i + 1] * (1 - alpha) + color[1] * alpha);
    px[i + 2] = Math.round(px[i + 2] * (1 - alpha) + color[2] * alpha);
  };
  for (let c = 0; c < 26; c++) {
    const cx = Math.floor(rnd() * PUZZLE_W);
    const cy = Math.floor(rnd() * PUZZLE_H);
    const radius = 8 + Math.floor(rnd() * 34);
    const color = palette.accents[Math.floor(rnd() * palette.accents.length)];
    const alpha = 0.1 + rnd() * 0.2;
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= radius * radius) blend(x, y, color, alpha);
      }
    }
  }
  for (let s = 0; s < 350; s++) {
    const x = Math.floor(rnd() * PUZZLE_W);
    const y = Math.floor(rnd() * PUZZLE_H);
    blend(x, y, rnd() > 0.5 ? [255, 255, 255] : [0, 0, 0], 0.05 + rnd() * 0.08);
  }
  return px;
}

function insideRoundedRect(x, y, rx, ry, w, h, r) {
  const cx = Math.max(rx + r, Math.min(x, rx + w - r));
  const cy = Math.max(ry + r, Math.min(y, ry + h - r));
  const dx = x - cx, dy = y - cy;
  return x >= rx && x < rx + w && y >= ry && y < ry + h && dx * dx + dy * dy <= r * r;
}

function drawGap(px, gx, gy) {
  for (let y = gy - 2; y < gy + PIECE_SIZE + 2; y++) {
    for (let x = gx - 2; x < gx + PIECE_SIZE + 2; x++) {
      if (x < 0 || y < 0 || x >= PUZZLE_W || y >= PUZZLE_H) continue;
      const outer = insideRoundedRect(x, y, gx, gy, PIECE_SIZE, PIECE_SIZE, 9);
      const inner = insideRoundedRect(x, y, gx + 2, gy + 2, PIECE_SIZE - 4, PIECE_SIZE - 4, 7);
      const i = (y * PUZZLE_W + x) * 4;
      if (outer && !inner) {
        px[i] = 255; px[i + 1] = 255; px[i + 2] = 255; px[i + 3] = 235;
      } else if (inner) {
        px[i] = Math.round(px[i] * 0.35);
        px[i + 1] = Math.round(px[i + 1] * 0.35);
        px[i + 2] = Math.round(px[i + 2] * 0.35);
      }
    }
  }
}

function cropPiece(px, gx, gy) {
  const out = new Uint8Array(PIECE_SIZE * PIECE_SIZE * 4);
  for (let y = 0; y < PIECE_SIZE; y++) {
    for (let x = 0; x < PIECE_SIZE; x++) {
      const oi = (y * PIECE_SIZE + x) * 4;
      if (!insideRoundedRect(x, y, 0, 0, PIECE_SIZE, PIECE_SIZE, 9)) {
        out[oi + 3] = 0;
        continue;
      }
      const si = ((gy + y) * PUZZLE_W + (gx + x)) * 4;
      out[oi] = px[si]; out[oi + 1] = px[si + 1]; out[oi + 2] = px[si + 2]; out[oi + 3] = 255;
      const inner = insideRoundedRect(x, y, 2, 2, PIECE_SIZE - 4, PIECE_SIZE - 4, 7);
      if (!inner) {
        out[oi] = 255; out[oi + 1] = 255; out[oi + 2] = 255; out[oi + 3] = 225;
      }
    }
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8), 0);
  crcData.set(data, 4);
  view.setUint32(8 + data.length, crc32(crcData));
  return out;
}

async function encodePNG(width, height, rgba) {
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1);
  }
  const compressedStream = new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"));
  const compressed = new Uint8Array(await new Response(compressedStream).arrayBuffer());
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const parts = [signature, pngChunk("IHDR", ihdr), pngChunk("IDAT", compressed), pngChunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}

// ---------- 验证接口 ----------

// ---------- 答题验证（三数加减，聊天内答题） ----------
// 题目由服务端随机生成：a ± b ± c = ?（a 取 2–12，b、c 取 1–9，两个
// 运算符随机、加法略多；中间结果与最终答案都必须 >= 0，最终答案
// <= 20，不满足就重新生成）。正确答案只存服务端 vquiz:；4 个选项是
// 答案加 3 个相近的干扰数（0–30 内、互不重复、顺序打乱）。答错换
// 新题，答错 3 次与滑块共用 60 秒
// 冷却（vcool:）；题目 5 分钟过期。
function makeQuizQuestion() {
  let a, b, c, op1, op2, mid, ans;
  do {
    a = 2 + Math.floor(Math.random() * 11); // 2..12
    b = 1 + Math.floor(Math.random() * 9); // 1..9
    c = 1 + Math.floor(Math.random() * 9); // 1..9
    op1 = Math.random() < 0.6 ? 1 : -1;
    op2 = Math.random() < 0.6 ? 1 : -1;
    mid = a + op1 * b;
    ans = mid + op2 * c;
  } while (mid < 0 || ans < 0 || ans > 20);
  const picked = new Set();
  const offsets = [1, -1, 2, -2, 3, -3, 10, -10, 4, -4, 5, -5];
  for (let i = offsets.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [offsets[i], offsets[j]] = [offsets[j], offsets[i]];
  }
  for (const off of offsets) {
    if (picked.size >= 3) break;
    const v = ans + off;
    if (v >= 0 && v <= 30 && v !== ans) picked.add(v);
  }
  // 偏移凑不齐 3 个时从 0..30 顺序补足（ans <= 20，必然补得齐）。
  for (let v = 0; picked.size < 3 && v <= 30; v++) {
    if (v !== ans) picked.add(v);
  }
  const options = [String(ans), ...[...picked].map(String)];
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }
  return {
    q: `${a} ${op1 > 0 ? "+" : "-"} ${b} ${op2 > 0 ? "+" : "-"} ${c} = ?`,
    options,
    correct: options.indexOf(String(ans))
  };
}

async function sliderFailTotal(userId, env) {
  return Number((await hotGet(env, `vfail:${userId}`)) || 0);
}

// 验证通过的统一收尾（滑块与答题共用）：删验证提示消息、打标、
// 验证通过后更新欢迎消息，并将待验证资料卡关联到用户话题。
// 已验证过再走进来（旧按钮重复点）只删提示，不重复发通过通知。
async function completeVerification(userId, env, ctx, extraMsgs = [], state = null, language) {
  if (await privateRole(Number(userId),env)!==false) return;
  const passTs = Date.now();
  const original = JSON.parse(await hotGet(env,"vprompt_msgs:"+userId) || "[]").find(x=>x.welcome);
  const code = language || original?.code || state?.profile?.language;
  // 已知 ID 的验证消息（如刚答对的那道题）直接删，不依赖存储记录。
  for (const item of extraMsgs) {
    if (!item || !item.chat_id || !item.message_id) continue;
    try {
      await tg("deleteMessage", { chat_id: item.chat_id, message_id: item.message_id }, env);
    } catch {}
  }
  await deleteVerifyPrompts(userId, env, passTs);
  // 刚写入的题目/提示记录在 KV 兜底路径可能还没同步到本次读取，
  // 当场删不到。后台延迟重试几轮，只删通过时刻之前发出的验证消息，
  // 不会误删下一轮验证的新消息。
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil((async () => {
      for (const delay of [3000, 10000, 30000]) {
        await new Promise(resolve => setTimeout(resolve, delay));
        try {
          if (await isVerified(userId, env)) {
            await deleteVerifyPrompts(userId, env, passTs);
          }
        } catch {}
      }
    })());
  }
  await hotDelete(env, `vprompt:${userId}`);
  if (!state) state = await loadUserState(env, userId);
  if (await isVerified(userId, env, state)) return;
  // Discard any still-live entries written by pre-v11 deployments.
  await hotDelete(env, `vhold:${routingScope(env)}:${userId}`);
  await markVerified(env, userId, state);
  await hotDelete(env, `vfail:${userId}`);
  if (await isBanned(userId, env, state)) {
    await notifyBan(env,userId,code);
    return;
  }
  try { await showVerified(env,userId,code,original); }
  catch { console.warn("Unable to update verification message"); }
  if (state?.profile && !state.topicThreadId) {
    const p=state.profile;
    await getTopicForUser(userId,{id:Number(userId),first_name:p.firstName,last_name:p.lastName,username:p.username,language_code:code},env,state);
  }
  const fresh = await loadUserState(env, userId);
  if (fresh?.verified && !fresh.banned) await refreshCards(env,userId,fresh).catch(()=>{});
}

// ---------- 聊天答题验证（验证页打不开时的全网通入口） ----------
// 验证页托管在 workers.dev，部分网络打不开。提示消息上的
// 「🧮 答题验证」按钮走 callback，全程在 Telegram 内出题点选，
// 不依赖任何外部网络。题目生成器、vquiz: 状态和
// completeVerification 收尾与滑动验证共用防刷规则。
function renderQuiz(env,chatId,code,question,mid=null) {
  const options = question.options.map((text,i)=>({text:String(text),callback_data:"vq:"+i}));
  return sendActionCard(env,chatId,{text:tr(code,"quiz")+"\n\n"+question.q},{
    inline_keyboard:[options.slice(0,2),options.slice(2)]
  },mid);
}

async function sendChatQuiz(userId, chatId, env, code) {
  let fails = 0;
  try {
    const existing = JSON.parse((await hotGet(env, `vquiz:${userId}`)) || "null");
    if (existing && typeof existing.fails === "number") fails = existing.fails;
  } catch {}
  const question = makeQuizQuestion();
  const record = { correct: question.correct, fails, exp: Date.now() + 5 * 60 * 1000 };
  await hotPut(env, `vquiz:${userId}`, JSON.stringify(record), 360);
  // 发新题前先删旧题，聊天里只留一道题；新题 ID 记录下来，
  // 验证通过时与提示消息一起删除。
  await deleteVerifyMessages(userId, env, ["vquiz_msgs"]);
  const sent = await renderQuiz(env,chatId,code,question);
  if (sent && sent.message_id) {
    record.mid=sent.message_id;
    await hotPut(env,"vquiz:"+userId,JSON.stringify(record),360);
    await hotPut(env, `vquiz_msgs:${userId}`,
      JSON.stringify([{ chat_id: chatId, message_id: sent.message_id, ts: Date.now() }]),
      7 * 24 * 3600);
  }
}

// 滑动验证页「遇到问题？改用答题验证」：把答题题目发到聊天里。
async function handleVerifyToQuiz(request, env) {
  const body = await request.json().catch(() => null);
  const user = body?.initData ? await validateInitData(body.initData, env.BOT_TOKEN) : null;
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const userId = String(user.id);
  const state = await loadUserState(env, userId);
  if (await isVerified(userId, env, state)) return Response.json({ ok: true, already: true });
  if (await isBanned(userId, env, state)) {
    return Response.json({ ok: false, error: "banned" }, { status: 403 });
  }
  const cooldownUntil = Number((await hotGet(env, `vcool:${userId}`)) || 0);
  if (Date.now() < cooldownUntil) {
    return Response.json({ ok: false, error: "cooldown" }, { status: 429 });
  }
  await sendChatQuiz(userId, Number(userId), env,user.language_code);
  return Response.json({ ok: true });
}

async function handleCallbackQuery(query, env, ctx) {
  const userId = String(query.from?.id || "");
  const chat = query.message?.chat;
  const messageId = query.message?.message_id;
  const data = query.data || "";
  const code = query.from?.language_code || (chat?.type==="private" ? (await getProfile(env,userId))?.language : "en");
  const answer = async (text) => {
    try {
      await tg("answerCallbackQuery", {
        callback_query_id: query.id,
        ...(text ? { text } : {})
      }, env);
    } catch {}
  };
  if (data.startsWith("card:")) {
    try { return await contactAction(query,env,answer); }
    catch { return answer("操作未完成，请检查机器人权限后重试。"); }
  }
  if (data.startsWith("cfg:")) {
    if (chat?.type !== "private" || chat.id !== query.from.id || !await isGroupAdmin(query,env))
      return answer("仅限机器人所有者私聊操作。");
    await answer();
    const text = "/" + data.slice(4);
    const [cmd,...args] = text.split(" ");
    if (cmd==="/experiments" && isOwner(query.from.id,env)) {
      const show=(body,buttons)=>settingsCard(env,chat.id,messageId,body,settingsBack({inline_keyboard:buttons}));
      if (["on","off"].includes(args[0]) && !await hotPut(env,EMBED_BUTTONS_KEY,args[0]==="on"?"1":"0"))
        return show("保存失败，请重试。",[[settingButton("重试","experiments")]]);
      const enabled=await hotGet(env,EMBED_BUTTONS_KEY)==="1";
      return show("🧪 实验功能 · Bot API 10.3\n\n消息内嵌按钮 · "+(enabled?"已开启":"已关闭")+
        "\n开启后，新发的验证、答题和解封申请会在消息正文内显示按钮。部分格式会使用原按钮。旧版客户端可能无法显示新按钮。",
        [[settingButton(enabled?"关闭消息内嵌按钮":"开启消息内嵌按钮",enabled?"experiments off":"experiments on")]]);
    }
    if(cmd==="/s" && isOwner(query.from.id,env)){
      const [sid,index,...rest]=args;
      if(!/^[0-5]$/.test(index) || !/^[a-f0-9]{12}$/.test(sid)) return;
      return privateSettings({chat,from:query.from,text,sourceScope:sid,settingsCardId:messageId},env,"/"+sourceKinds[index],rest.join(" "),true);
    }
    if (cmd==="/start" || (!Object.hasOwn(LABEL,cmd.slice(1)) && !ADMIN_COMMAND_NAMES.has(cmd) && !["/settings","/help","/source"].includes(cmd))) return;
    await privateSettings({chat,from:query.from,text,settingsCardId:messageId},env,cmd,args.join(" "),true);
    return;
  }
  if (data.startsWith("banned:")) {
    if (chat?.type !== "private" || chat.id !== query.from.id ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有机器人所有者可以查看封禁名单。");
      return;
    }
    const page = Number(data.slice("banned:".length));
    const listed = await buildBannedListPage(page, env);
    await answer();
    if (messageId) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id,
          message_id: messageId,
          text: listed.text,
          reply_markup:settingsBack(listed.replyMarkup)
        }, env);
      } catch (e) {
        console.error("banned list page edit failed:", e?.message || String(e));
      }
    }
    return;
  }
  if (data.startsWith("antispam:")) {
    if (chat?.type !== "private" || chat.id !== query.from.id ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有机器人所有者可以调整拦截强度。");
      return;
    }
    const level = data.slice("antispam:".length);
    if (!ANTISPAM_LEVELS.some(item => item.key === level)) {
      await answer();
      return;
    }
    await env.BOT_DATA.put("config:antispam_level", level);
    invalidateConfig(env, "antispam_level");
    await answer(`拦截强度已切换为：${antispamLevelLabel(level)}`);
    const panel = await buildAntispamPanel(env);
    if (messageId) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id, message_id: messageId,
          text: panel.text, reply_markup: settingsBack(panel.replyMarkup)
        }, env);
      } catch (e) {
        console.error("antispam panel edit failed:", e?.message || String(e));
      }
    }
    return;
  }
  if (data.startsWith("kwgroup:")) {
    if (chat?.type !== "private" || chat.id !== query.from.id ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有机器人所有者可以调整屏蔽词预设。");
      return;
    }
    const group = KEYWORD_PRESET_GROUPS.find(
      item => item.id === data.slice("kwgroup:".length));
    if (!group) {
      await answer();
      return;
    }
    const words = await getWords(env);
    let next;
    let toast;
    if (keywordGroupEnabled(group, words)) {
      const remove = new Set(group.keywords.map(word => word.toLowerCase()));
      next = words.filter(word => !remove.has(String(word).toLowerCase()));
      toast = `已停用「${group.label}」，移出 ${words.length - next.length} 个词`;
    } else {
      const existing = new Set(words.map(word => String(word).toLowerCase()));
      const added = group.keywords.filter(word => !existing.has(word.toLowerCase()));
      next = [...words, ...added];
      toast = `已启用「${group.label}」，加入 ${added.length} 个词`;
    }
    await env.BOT_DATA.put("config:blocked_words", JSON.stringify(next));
    invalidateConfig(env, "blocked_words");
    await answer(toast);
    const panel = await buildAntispamPanel(env);
    if (messageId) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id, message_id: messageId,
          text: panel.text, reply_markup: settingsBack(panel.replyMarkup)
        }, env);
      } catch (e) {
        console.error("kwgroup panel edit failed:", e?.message || String(e));
      }
    }
    return;
  }
  if (data === "appeal:start") {
    if (chat?.type==="private") {
      const active=JSON.parse(await hotGet(env,cardKey(env,userId,"appeal"))||"null");
      if (active && active.mid!==messageId) return answer(tr(code,"expired"));
    }
    if (!chat || chat.type !== "private") {
      await answer();
      return;
    }
    if (!(await isBanned(userId,env)) && !(await isTopicClosed(userId,env))) {
      await answer(); await appealCard(env,userId,code,"approved",query.message);
      return;
    }
    const appeal = await getAppeal(userId, env);
    if (appeal?.status === "pending") {
      await answer(); await appealCard(env,userId,code,"pending",query.message);
      return;
    }
    if (appeal?.status === "rejected") {
      await answer(); await appealCard(env,userId,code,"rejected",query.message);
      return;
    }
    if (await getAppealState(env,userId)==="await_text") {
      await answer();
      return appealCard(env,userId,code,"explain",query.message);
    }
    await setAppealState(env, userId, "await_slider");
    await answer();
    await appealCard(env,userId,code,"challenge",query.message);
    return;
  }
  if (data.startsWith("appeal:ok:") || data.startsWith("appeal:no:")) {
    if (!chat || chat.id !== adminChatId(env) ||
        !(await isGroupAdmin({ from: query.from }, env))) {
      await answer("只有机器人所有者可以审核解封申请。");
      return;
    }
    const approved = data.startsWith("appeal:ok:");
    const [, ,targetId,stamp] = data.split(":");
    const appeal = await getAppeal(targetId, env);
    if (!appeal || appeal.status !== "pending" || (stamp ? Number(stamp)!==appeal.createdAt :
        !!(await hotGet(env,"appeal_v2:"+targetId))) || !await isBanned(targetId,env)) {
      await answer("这条申请已处理或不存在。");
      return;
    }
    if (approved) {
      await unbanUser(targetId,env);
      await markVerified(env,targetId);
    }
    appeal.status = approved ? "approved" : "rejected";
    appeal.decidedAt = Date.now();
    await saveAppeal(targetId, appeal, env);
    await setAppealState(env, targetId, null);
    await refreshCards(env,targetId,await loadUserState(env,targetId)).catch(()=>{});
    await answer(approved ? "已通过解封。" : "已驳回，继续封禁。");
    if (messageId && query.message?.text) {
      try {
        await tg("editMessageText", {
          chat_id: chat.id, message_id: messageId,
          text: query.message.text +
            `\n\n${approved ? "✅ 已通过解封" : "❌ 未通过，继续封禁"}（审核人：${displayName(query.from)}）`
        }, env);
      } catch (e) {
        console.error("appeal card edit failed:", e?.message || String(e));
      }
    }
    try {
      await appealCard(env,targetId,null,approved?"approved":"rejected");
    } catch {}
    return;
  }
  if (!userId || !chat || chat.type !== "private") {
    await answer();
    return;
  }
  const state = await loadUserState(env, userId);
  if (await isVerified(userId, env, state)) {
    await answer(tr(code,"done"));
    // 残留的验证消息（提示/旧题目）顺手删掉，不留重复验证入口。
    if ((data === "vnet" || data.startsWith("vq:")) && messageId) {
      try {
        if (data==="vnet") await tg("editMessageReplyMarkup",{chat_id:chat.id,message_id:messageId,reply_markup:{inline_keyboard:[]}},env);
        else await tg("deleteMessage",{chat_id:chat.id,message_id:messageId},env);
      } catch {}
      await deleteVerifyPrompts(userId, env);
    }
    return;
  }
  if (await isBanned(userId, env, state)) {
    await answer(); await notifyBan(env,userId,code);
    return;
  }
  if (data === "vnet") {
    const cooldownUntil = Number((await hotGet(env, `vcool:${userId}`)) || 0);
    if (Date.now() < cooldownUntil) {
      await answer(tr(code,"wait"));
      return;
    }
    await answer();
    await sendChatQuiz(userId,chat.id,env,code);
    return;
  }
  if (data.startsWith("vq:")) {
    const choice = Number(data.slice(3));
    const raw = await hotGet(env, `vquiz:${userId}`);
    if (!raw) {
      await answer(tr(code,"expired"));
      return;
    }
    const record = JSON.parse(raw);
    if (record.mid && record.mid!==messageId) return answer(tr(code,"expired"));
    if (Date.now() > record.exp) {
      await hotDelete(env, `vquiz:${userId}`);
      await answer(tr(code,"expired"));
      return;
    }
    if (choice === record.correct) {
      await hotDelete(env, `vquiz:${userId}`);
      await answer();
      await completeVerification(userId, env, ctx,
        messageId ? [{ chat_id: chat.id, message_id: messageId }] : [], state,code);
      return;
    }
    record.fails += 1;
    if (record.fails >= 3) {
      await hotDelete(env, `vquiz:${userId}`);
      await hotPut(env, `vcool:${userId}`, String(Date.now() + 60 * 1000), 120);
      await answer(tr(code,"wait"));
      if (messageId) {
        try {
          await tg("editMessageText", {
            chat_id: chat.id,
            message_id: messageId,
            text: tr(code,"wait")
          }, env);
        } catch {}
      }
      return;
    }
    const question = makeQuizQuestion();
    const next = { correct: question.correct, fails: record.fails, exp: record.exp, mid:messageId };
    await hotPut(env, `vquiz:${userId}`, JSON.stringify(next), 360);
      await answer(tr(code,"wrong"));
    if (messageId) {
      try {
        await renderQuiz(env,chat.id,code,question,messageId);
      } catch {}
    }
    return;
  }
  await answer();
}

async function handleVerifyChallenge(request, env) {
  const body = await request.json().catch(() => null);
  const user = body?.initData ? await validateInitData(body.initData, env.BOT_TOKEN) : null;
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const userId = String(user.id);
  const state = await loadUserState(env, userId);
  if (await isBanned(userId,env,state) || await isTopicClosed(userId,env,state)) {
    // 反广告申诉人就是被封状态，滑动验证是申诉前置步骤，放行拿题。
    const appealState = await getAppealState(env, userId, state);
    if (appealState !== "await_slider") {
      return Response.json({ ok: false, error: "banned" }, { status: 403 });
    }
  }
  const cooldownUntil = Number((await hotGet(env, `vcool:${userId}`)) || 0);
  if (Date.now() < cooldownUntil) {
    return Response.json({ ok: false, error: "cooldown" }, { status: 429 });
  }
  const oldNonce = await hotGet(env, `vchal_user:${userId}`);
  if (oldNonce) await hotDelete(env, `vchal:${oldNonce}`);
  const nonce = [...crypto.getRandomValues(new Uint8Array(16))]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const seed = crypto.getRandomValues(new Uint32Array(1))[0];
  const rnd = mulberry32(seed ^ 0x9e3779b9);
  const gx = 56 + Math.floor(rnd() * (PUZZLE_W - PIECE_SIZE - 72));
  const gy = 14 + Math.floor(rnd() * (PUZZLE_H - PIECE_SIZE - 28));
  const record = {
    userId, seed, gx, gy,
    exp: Date.now() + 5 * 60 * 1000,
    fails: 0,
    createdAt: Date.now()
  };
  await hotPut(env, `vchal:${nonce}`, JSON.stringify(record), 360);
  await hotPut(env, `vchal_user:${userId}`, nonce, 360);
  // 只下发拼图块的纵向位置（gy），横向缺口坐标 gx 只存服务端。
  const failsTotal = await sliderFailTotal(userId, env);
  return Response.json({ ok: true, nonce, w: PUZZLE_W, h: PUZZLE_H, piece: PIECE_SIZE, py: gy, failsTotal });
}

async function handleVerifyImg(url, env) {
  const nonce = url.searchParams.get("nonce") || "";
  const part = url.searchParams.get("part");
  const raw = nonce ? await hotGet(env, `vchal:${nonce}`) : null;
  if (!raw) return new Response("Not found", { status: 404 });
  const record = JSON.parse(raw);
  if (Date.now() > record.exp) return new Response("Gone", { status: 410 });
  const scene = renderScene(record.seed);
  let png;
  if (part === "piece") {
    png = await encodePNG(PIECE_SIZE, PIECE_SIZE, cropPiece(scene, record.gx, record.gy));
  } else {
    drawGap(scene, record.gx, record.gy);
    png = await encodePNG(PUZZLE_W, PUZZLE_H, scene);
  }
  return new Response(png, {
    headers: { "content-type": "image/png", "cache-control": "no-store" }
  });
}

async function handleVerifySubmit(request, env, ctx) {
  const body = await request.json().catch(() => null);
  const user = body?.initData ? await validateInitData(body.initData, env.BOT_TOKEN) : null;
  if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const userId = String(user.id);
  const nonce = String(body?.nonce || "");
  const raw = nonce ? await hotGet(env, `vchal:${nonce}`) : null;
  if (!raw) return Response.json({ ok: false, error: "expired" });
  const record = JSON.parse(raw);
  if (record.userId !== userId || Date.now() > record.exp ||
      (await hotGet(env,"vchal_user:"+userId))!==nonce) {
    return Response.json({ ok: false, error: "expired" });
  }
  const x = Number(body?.x);
  const elapsed = Date.now() - record.createdAt;
  const passed = Number.isFinite(x) && Math.abs(x - record.gx) <= 8 && elapsed >= 700;
  if (!passed) {
    record.fails += 1;
    const failsTotal = (await sliderFailTotal(userId, env)) + 1;
    await hotPut(env, `vfail:${userId}`, String(failsTotal), 3600);
    if (record.fails >= 3) {
      await hotDelete(env, `vchal:${nonce}`);
      await hotDelete(env, `vchal_user:${userId}`);
      await hotPut(env, `vcool:${userId}`, String(Date.now() + 60 * 1000), 120);
      return Response.json({ ok: false, error: "locked", failsTotal });
    }
    await hotPut(env, `vchal:${nonce}`, JSON.stringify(record), 360);
    return Response.json({ ok: false, error: "wrong", fails: record.fails, failsTotal });
  }
  await hotDelete(env, `vchal:${nonce}`);
  await hotDelete(env, `vchal_user:${userId}`);
  const state = await loadUserState(env, userId);
  // 申诉滑动验证通过：推进到提交说明一步，不走普通验证收尾
  // （普通收尾对封禁用户只会回一句无法发送）。
  if ((await isBanned(userId,env,state) || await isTopicClosed(userId,env,state)) && (await getAppealState(env,userId,state)) === "await_slider") {
    await setAppealState(env, userId, "await_text", state);
    await deleteVerifyPrompts(userId, env);
    await appealCard(env,userId,user.language_code,"explain");
    return Response.json({ ok: true });
  }
  if (await isBanned(userId,env,state) || await isTopicClosed(userId,env,state)) return Response.json({ok:false,error:"banned"},{status:403});
  await completeVerification(userId, env, ctx, [], state,user.language_code);
  return Response.json({ ok: true });
}

// 验证通过后的正常处理：存资料、建/取话题、关键词过滤、转发。
async function processUserMessage(message, env, opts = {}) {
  const userId = String(message.from.id);
  const adminId = adminChatId(env);
  const state = opts.state || await loadUserState(env, userId);

  if (await isBanned(userId, env, state)) return;
  if (!await canChat(userId,env,state)) throw new Error("Verification required");

  const text = message.text || message.caption || "";
  const [saved,blocked] = await Promise.all([
    saveProfile(message.from, env, state),
    containsBlockedWord(text, env)
  ]);

  // 过滤开启时命中屏蔽词即封禁，先于建话题处理：
  // 静默封禁开启时不建话题、不发新用户卡、两边都不提醒，
  // 只留封禁记录；关闭时照常建话题并在话题里提醒。
  if (blocked) {
    await banUser(userId, {
      reason: `命中屏蔽词「${blocked}」`,
      text,
      source: "autoban"
    }, env, state);
    await logIntercept(message,env,"屏蔽词 · "+blocked);
    await refreshCards(env,userId,state).catch(()=>{});
    if (!await getSilentBanEnabled(env)) await notifyBan(env,userId,message.from.language_code);
    return;
  }

  let threadId = await getTopicForUser(userId, message.from, env, state);
  if (!saved.changed) await renameTopic(env,userId,threadId,message.from);

  if (!saved.isNew && saved.changed) {
    // 资料更新卡片：话题失效则重建后重发。
    const r = await withTopicRetry(userId, message.from, env, threadId, tid =>
      updateTopicProfile(userId, saved.profile, tid, env), state
    );
    threadId = r.threadId;
  }

  {
    const spam = await recordSpamMessage(userId, env, state);
    if (spam.muted) {
      await logIntercept(message,env,"刷屏禁言");
      await tg("sendMessage", {
        chat_id: message.chat.id,
        text: spam.config.muteMs > 0
          ? `你发送消息过于频繁，已被禁言 ${formatDuration(spam.config.muteMs)}。禁言期间的消息不会转发给管理员。`
          : "你发送消息过于频繁，已被永久禁言。如有疑问，请等待管理员处理。"
      }, env);
      const r = await withTopicRetry(userId, message.from, env, threadId, tid =>
        tg("sendMessage", {
          chat_id: adminId,
          message_thread_id: tid,
          text: [
            "🔇 用户触发刷屏禁言",
            `统计窗口：${formatDuration(spam.config.windowMs)} 内发送 ${spam.count} 条`,
            `禁言时长：${spam.config.muteMs > 0 ? formatDuration(spam.config.muteMs) : "永久"}`,
            `用户 ID：${userId}`,
            "私聊解除：/spam_reset 用户ID"
          ].join("\n")
        }, env), state
      );
      threadId = r.threadId;
      return;
    }
  }

  // 用户在私聊里引用了某条消息时，把它解析成话题里对应的消息 id，
  // 让转过去的副本在管理群那边也显示为对那条消息的引用。
  let replyToTopicMessageId = null;
  const userReplied = message.reply_to_message;
  if (userReplied && userReplied.message_id) {
    const target = await resolveReplyTarget(env, message.chat.id, userReplied.message_id);
    if (target && Number(target.c) === Number(adminId)) {
      replyToTopicMessageId = target.m;
    }
  }

  // 真正转发用户消息；话题被删时自动重建后再转一次。
  const forward = await withTopicRetry(userId, message.from, env, threadId, tid => {
    const body = {
      chat_id: adminId,
      from_chat_id: message.chat.id,
      message_id: message.message_id,
      message_thread_id: tid
    };
    if (replyToTopicMessageId) body.reply_to_message_id = replyToTopicMessageId;
    return tg("copyMessage", body, env);
  }, state);
  if (forward.closed) {
    // 话题已被管理员关闭：不重建、不转发，告诉用户会话已关闭。
    await notifyBan(env,userId,message.from.language_code);
    return;
  }
  threadId = forward.threadId;
  const copied = forward.result;

  // 宽松档单平台标记提醒（只提醒不封禁），发一次就清标记。
  // 标记随 loadUserState 一次查回，不再每条消息单独读。
  const warnRaw = state && state.aswarnRaw !== undefined
    ? state.aswarnRaw : await hotGet(env, `aswarn:${userId}`);
  if (warnRaw) {
    await hotDelete(env, `aswarn:${userId}`);
    if (state) state.aswarnRaw = null;
    let warnPlatforms = [];
    try { warnPlatforms = JSON.parse(warnRaw); } catch {}
    try {
      await tg("sendMessage", {
        chat_id: adminId,
        message_thread_id: threadId,
        text: [
          "⚠️ 反广告平台标记提醒（宽松档，未封禁）",
          `标记平台：${warnPlatforms.join("、") || "反广告平台"}`,
          `用户 ID：${userId}`,
          "如确认是广告号，可 /ban 封禁；调强度请私聊发送 /antispam。"
        ].join("\n")
      }, env);
    } catch (e) {
      console.error("antispam warn notice failed:", e?.message || String(e));
    }
  }

  // 记录原消息与话题副本的对应关系，供编辑同步查找（见 handleEditedMessage）。
  const [,awaitingFirst] = await Promise.all([
    linkMessages(env, message.chat.id, message.message_id, adminId, copied?.message_id),
    hotGet(env,"await_first:"+userId).catch(()=>null)
  ]);
  try {
    if (awaitingFirst) await hotPut(env,"await_first:"+userId,"",60);
    await sendReceipt(env,userId,message.from.language_code,saved.isNew || !!awaitingFirst,opts.ctx);
  } catch { console.warn("Receipt unavailable after forwarding"); }
  return true;
}

async function handlePrivateBlock(event,env) {
  if (event.chat?.type !== "private" || event.new_chat_member?.status !== "kicked" ||
      event.old_chat_member?.status === "kicked" || !event.new_chat_member?.user?.is_bot) return;
  const id = String(event.chat.id);
  const state = await loadUserState(env,id);
  const name = state?.profile?.display || displayName(event.chat);
  const text = ["🚫 用户已拉黑机器人","昵称："+name,"用户 ID："+id,
    "对方已停止接收机器人消息。此操作不会改变管理群的封禁名单。"].join("\n");
  const body = {chat_id:adminChatId(env),text,disable_notification:true};
  if (state?.topicThreadId && !state.topicClosed) {
    try { return await tg("sendMessage",{...body,message_thread_id:Number(state.topicThreadId)},env); }
    catch(e) { if (!/thread|topic|not found/i.test(e.message)) throw e; }
  }
  await tg("sendMessage",body,env);
}

async function startTopic(message,env,state,newSource=false) {
  const id = String(message.from.id);
  if (state?.topicThreadId) {
    const saved=await saveProfile(message.from,env,state);
    if ((saved.changed && !saved.isNew) || newSource) await updateTopicProfile(id,saved.profile,state.topicThreadId,env);
    else await renameTopic(env,id,state.topicThreadId,message.from);
    return;
  }
  const saved=await saveProfile(message.from,env,state);
  if (saved.isNew) await hotPut(env,"await_first:"+id,"1");
  await getTopicForUser(id,message.from,env,state);
}

async function handleMessage(message, env, ctx) {
  if (!message || !message.from || message.from.is_bot) return;

  const adminId = adminChatId(env);

  // 管理群消息：无论 General 还是用户话题，先识别管理命令。
  if (message.chat?.id === adminId) {
    await handleAdminMessage(message, env);
    return;
  }

  // 只处理用户私聊。
  if (message.chat?.type !== "private") return;

  const userId = String(message.from.id);
  if (!message.from.language_code) {
    const fallback=(await getProfile(env,userId))?.language;
    if (fallback) message.from={...message.from,language_code:fallback};
  }

  const [token,...args] = (message.text || "").trim().split(/\s+/);
  const cmd = token.split("@")[0].toLowerCase();
  const [admin,state] = await Promise.all([
    privateRole(message.from.id,env),
    isOwner(userId,env) ? null : loadUserState(env,userId)
  ]);
  if (admin===null) {
    await tg("sendMessage",{chat_id:message.chat.id,text:locale(message.from.language_code).startsWith("zh")
      ? "暂时无法确认身份，这条消息未转发，请稍后重试。"
      : "Could not check permissions. This message was not forwarded. Please retry later."},env);
    return;
  }
  if (admin) {
    if (!isOwner(userId,env)) {
      await tg("sendMessage",{chat_id:message.chat.id,text:"仅机器人所有者可配置。请在指定管理群的话题内回复用户。"},env);
      return;
    }
    if (cmd!=="/start" && await privateSettings(message,env,cmd,args.join(" "),true)) return;
    return privateSettings(message,env,"/settings","",true);
  }
  if (cmd === "/start") {
    const newSource=await rememberSource(env,message,!!(state?.verified || state?.topicThreadId));
    if (await isBanned(userId,env,state) || await isTopicClosed(userId,env,state)) {
      return notifyBan(env,userId,message.from.language_code);
    }
    const verified = await canChat(userId,env,state);
    const greetingTask = verified
      ? template(env,newSource && !state?.verified ? "welcome":"returning",message.from.language_code,false,await sourceId(env,userId)).then(item=>sendRich(env,userId,item))
      : sendVerifyPrompt(message,env,true);
    if (verified) {
      await deleteVerifyPrompts(userId,env);
      await Promise.all([greetingTask,startTopic(message,env,state,newSource).catch(()=>console.warn("Topic unavailable"))]);
    } else {
      await Promise.all([greetingTask, pendingContact(message,env,state)]);
    }
    return;
  }
  if (ADMIN_COMMAND_NAMES.has(cmd) || ["/settings","/help","/cancel"].includes(cmd) ||
      (cmd.startsWith("/") && Object.hasOwn(LABEL,cmd.slice(1))) ||
      (message.reply_to_message?.from?.is_bot && message.reply_to_message?.text?.startsWith("⚙️ 编辑"))) return;

  // 一次查询拿到用户全部状态，后续判定与转发全程传递，
  // 不再逐项读 KV（无 D1 时 state 为 null，走原 KV 判定）。
  const banned = await isBanned(userId,env,state) || await isTopicClosed(userId,env,state);

  // Only the verification and appeal flows may consume unverified input.
  const verifiedKnown = await canChat(userId,env,state);
  const appealReady = banned && await getAppealState(env,userId,state)==="await_text";
  if (!verifiedKnown && !appealReady) {
    if (banned) return notifyBan(env,userId,message.from.language_code);
    // Ordinary input may prompt verification but must never reach the forum.
    if (!state?.profile) await saveProfile(message.from,env,state);
    await sendVerifyPrompt(message,env,false,true);
    return;
  }

  // 用户发的文字就是申诉说明，转发管理群等管理员按钮审核。
  if (banned && (await getAppealState(env,userId,state))==="await_text" && !message.text?.trim()) return appealCard(env,userId,message.from.language_code,"explain");
  if (banned && message.text &&
      (await getAppealState(env, userId, state)) === "await_text") {
    if (message.text.trim().startsWith("/")) return appealCard(env,userId,message.from.language_code,"explain");
    const explanation = message.text.trim().slice(0, 1000);
    const info = await getBanInfo(userId, env);
    const platforms = (info?.reason || "").match(/（(.+)）/)?.[1] || "";
    const prior = await getAppeal(userId,env);
    if (["pending","rejected"].includes(prior?.status)) return notifyBan(env,userId,message.from.language_code);
    const stamp = Date.now();
    const request = {status:"pending",platforms,explanation,createdAt:stamp};
    await saveAppeal(userId,request,env);
    await hotPut(env,"appeal_v2:"+userId,"1");
    try {
      await saveProfile(message.from, env, state);
      await tg("sendMessage", {
        chat_id: adminId,
        text: [
          "📝 解封申请",
          `昵称：${displayName(message.from)}`,
          `用户名：${message.from.username ? "@" + message.from.username : "未设置"}`,
          `用户 ID：${userId}`,
          "封禁原因："+(info?.reason || "未记录"),
          `封禁时间：${info ? formatBanTime(info.time) : "无记录"}`,
          "",
          "解封说明：",
          explanation
        ].join("\n"),
        reply_markup: {
          inline_keyboard: [[
            { text: "✅ 通过解封", callback_data: `appeal:ok:${userId}:${stamp}` },
            { text: "❌ 不通过", callback_data: `appeal:no:${userId}:${stamp}` },
          ]]
        }
      }, env);
    } catch (e) {
      await saveAppeal(userId,{...request,status:"retry"},env);
      await appealCard(env,userId,message.from.language_code,"explain");
      return;
    }
    await setAppealState(env,userId,null,state);
    await appealCard(env,userId,message.from.language_code,"pending");
    return;
  }

  if (banned) {
    await logIntercept(message,env,"已封禁");
    return notifyBan(env,userId,message.from.language_code);
  }

  if (await getAntispamLevel(env) === "strict") {
    const verdict = await evaluateAntispam(userId, env, state);
    if (verdict.action === "ban") {
      await antispamBan(message, verdict.platforms, env, state);
      return;
    }
    if (verdict.action === "warn") {
      const warnRaw = JSON.stringify(verdict.platforms);
      await hotPut(env, `aswarn:${userId}`, warnRaw, 86400);
      if (state) state.aswarnRaw = warnRaw;
    }
  }

  // 刷屏禁言中：消息静默丢弃（不转发、不回复，避免越回越刷）。
  if (await isMuted(userId, env, state)) {
    await logIntercept(message,env,"禁言中");
    return;
  }

  await processUserMessage(message, env, { ctx, state });
}

// 话题关闭/解锁事件：关闭话题 = /ban，解锁话题 = /unban。
// Telegram 以服务消息下发 forum_topic_closed / forum_topic_reopened；
// message_thread_id 就是被操作的话题。收到后记一个 topic_closed 标记，
// 该用户再发消息时只回一句提醒，不转发、不重建。
async function handleTopicCloseEvent(message, env) {
  const closed = Boolean(message.forum_topic_closed);
  const reopened = Boolean(message.forum_topic_reopened);
  if (!closed && !reopened) return false;
  let userId = null;
  const threadId = message.message_thread_id;
  if (threadId) {
    userId = await getTopicUser(env, threadId);
  }
  if (!userId) return true;
  if (closed) {
    await env.BOT_DATA.put(`topic_closed:${userId}`, "1");
    await updateUserState(env, userId, { topicClosed: true });
    // 关话题 = 封禁：写入封禁名单并记录原因。已因自动封禁/
    // 手动封禁在名单里的保留原记录，不被关话题覆盖。
    if (!(await isBanned(userId, env))) {
      await banUser(userId, {
        reason: "管理员关闭话题",
        text: "",
        source: "topic_close"
      }, env);
    }
    console.warn(`[topic] closed for user ${userId}, thread ${threadId}`);
  } else {
    await env.BOT_DATA.delete(`topic_closed:${userId}`);
    await updateUserState(env, userId, { topicClosed: false });
    // 解锁话题 = 解除封禁，但只解除关话题带来的那次封禁；
    // 自动封禁/手动封禁的记录不因重开话题被清掉。
    const info = await getBanInfo(userId, env);
    if (info?.source === "topic_close") {
      await clearAppeal(env,userId);
      await env.BOT_DATA.delete(`ban:${userId}`);
      await env.BOT_DATA.delete(`ban_info:${userId}`);
      await updateUserState(env, userId, { banned: false });
    }
    console.warn(`[topic] reopened for user ${userId}, thread ${threadId}`);
  }
  return true;
}

async function handleAdminMessage(message, env) {
  if (message.forum_topic_closed || message.forum_topic_reopened) {
    if (await isGroupAdmin(message,env)) await handleTopicCloseEvent(message,env);
    return;
  }
  const threadId = message.message_thread_id || null;
  const text = message.text || "";


  // 关键修复：先处理管理命令，不再因 General 没有 topic_user 映射而直接 return。
  if (text.startsWith("/")) {
    const handled = await handleAdminCommand(message, text, env);
    if (handled) return;
  }

  // 普通消息仅在用户专属话题内转发，General 的普通聊天不转发。
  if (!threadId || !message.message_id) return;

  const [userId,spamThread,target] = await Promise.all([
    getTopicUser(env,threadId),
    hotGet(env,"spam_forum:"+routingScope(env)),
    resolveReplyTarget(env,adminChatId(env),message.reply_to_message?.message_id)
  ]);
  if (!userId || Number(spamThread)===Number(threadId) || !await canChat(userId,env)) return;

  // 管理员在话题里引用了某条消息时，把它解析成用户侧对应的消息 id，
  // 让转过去的副本在用户那边也显示为对那条消息的引用。
  let replyToUserMessageId = null;
  const replied = message.reply_to_message;
  if (replied && replied.message_id) {
    if (target && Number(target.c) === Number(userId)) {
      replyToUserMessageId = target.m;
    }
  }

  const copyBody = {
    chat_id: Number(userId),
    from_chat_id: adminChatId(env),
    message_id: message.message_id
  };
  if (replyToUserMessageId) copyBody.reply_to_message_id = replyToUserMessageId;
  let copied;
  try { copied = await tg("copyMessage",copyBody,env); }
  catch (e) {
    if (!/bot was blocked by the user|bot is blocked by the user/i.test(e.message)) throw e;
    await tg("sendMessage",{chat_id:adminChatId(env),message_thread_id:threadId,disable_notification:true,
      text:"⚠️ 消息未送达，对方已拉黑机器人。"},env);
    return;
  }

  // 记录话题原消息与用户侧副本的对应关系，供编辑同步查找。
  await linkMessages(env, adminChatId(env), message.message_id, Number(userId), copied?.message_id);
}

async function handleAdminCommand(message, text, env) {
  const chatId = message.chat.id;
  const threadId = chatId === adminChatId(env) ? message.message_thread_id || null : null;
  const parts = text.trim().split(/\s+/);
  const command = parts[0].split("@")[0].toLowerCase();
  const arg = parts.slice(1).join(" ");

  const knownCommands = new Set([
    "/start", "/help", "/ping", "/stats", "/setmenu",
    "/ban", "/unban", "/banned",
    "/silent_ban_on", "/silent_ban_off", "/antispam",
    "/addword", "/delword", "/words",
    "/filter_on", "/filter_off",
    "/spam_set", "/spam_on",
    "/spam_off", "/spam_reset"
  ]);

  const reply = async (value, replyMarkup) => {
    if (chatId!==adminChatId(env)) {
      const rows = [];
      if (["/filter_on","/filter_off","/words"].includes(command)) {
        rows.push([settingButton("开启过滤","filter_on"),settingButton("关闭过滤","filter_off")]);
      }
      if (["/stats","/spam_on","/spam_off","/silent_ban_on","/silent_ban_off"].includes(command)) {
        rows.push([settingButton("开启刷屏禁言","spam_on"),settingButton("关闭刷屏禁言","spam_off")],
          [settingButton("开启静默封禁","silent_ban_on"),settingButton("关闭静默封禁","silent_ban_off")]);
      }
      const parent = command.startsWith("/filter_") ? "words" : /^\/(spam_|silent_)/.test(command) ? "stats" : "settings";
      return settingsCard(env,chatId,message.settingsCardId,value,settingsBack(replyMarkup || {inline_keyboard:rows},parent));
    }
    const body = { chat_id: chatId, text: value };
    // General 中有些客户端会传入 thread_id；有值就回复到原话题，没有则发到群主聊天区。
    if (threadId) body.message_thread_id = threadId;
    if (replyMarkup) body.reply_markup = replyMarkup;
    await tg("sendMessage", body, env);
  };

  // 管理操作只认绑定的 Telegram 用户。
  if (!(await isGroupAdmin(message, env))) {
    await reply("⛔ 只有机器人所有者可以使用管理指令。");
    return true;
  }

  // 没有的指令统一这样回，不转发给用户。
  const groupOnly = command === "/ban" || command === "/unban";
  if ((chatId === adminChatId(env)) !== groupOnly) {
    await reply(groupOnly ? "请在管理群中操作。" : "设置已移至私聊，请私聊机器人发送 /settings。");
    return true;
  }
  if (!knownCommands.has(command)) {
    await reply("没这个指令，点左下角菜单或发 /help 查看全部指令。");
    return true;
  }

  // 用户专属话题存在 topic_user 映射；General 通常没有。
  const topicUserId = threadId
    ? await getTopicUser(env, threadId)
    : null;

  if (command === "/start" || command === "/help") {
    await reply(ADMIN_HELP_TEXT);
    return true;
  }

  if (command === "/ping") {
    await reply("pong：机器人运行正常。");
    return true;
  }

  if (command === "/setmenu") {
    const result = await registerCommands(env);
    await ensureWebhook(env);
    await reply(
      `✅ 命令菜单已刷新\n管理员私聊 /settings 可打开管理菜单；\n普通用户只显示 /start。`
    );
    return true;
  }

  if (command === "/stats") {
    const countKeys = async prefix => {
      let total = 0;
      let cursor;
      do {
        const page = await env.BOT_DATA.list({
          prefix,
          limit: 1000,
          ...(cursor ? { cursor } : {})
        });
        total += page.keys.length;
        cursor = page.list_complete ? null : page.cursor;
      } while (cursor);
      return total;
    };

    const [userCount, banCount, words, filterEnabled, silentBanEnabled, spam, antispamLevel] = await Promise.all([
      countRegisteredUsers(env),
      countKeys("ban:"),
      getWords(env),
      getFilterEnabled(env),
      getSilentBanEnabled(env),
      getSpamConfig(env),
      getAntispamLevel(env)
    ]);

    // 标签统一 4 个字，冒号自然对齐，不用空格补位。
    await reply([
      "📊 统计与设置",
      `注册用户：${userCount}`,
      `封禁用户：${banCount}`,
      `屏蔽词数：${words.length} 个`,
      `关键过滤：${filterEnabled ? "开启" : "关闭"}`,
      `静默封禁：${silentBanEnabled ? "开启" : "关闭"}`,
      `广告拦截：${antispamLevelLabel(antispamLevel)}（${env.CAS_API_KEY ? "CAS+LOLS+神膠" : "LOLS+神膠"}）`,
      `刷屏禁言：${spam.enabled ? `开启（${formatDuration(spam.windowMs)}内 ${spam.threshold} 条，禁言 ${spam.muteMs > 0 ? formatDuration(spam.muteMs) : "永久"}）` : "关闭"}`
    ].join("\n"));
    return true;
  }

  if (command === "/ban" || command === "/unban") {
    let targetId = null;

    if (arg) {
      targetId = await resolveUserId(arg, env);
      if (!targetId) {
        await reply(
          `无法找到用户：${arg}\n` +
          "用户名方式仅支持曾经向机器人发送过消息、已保存资料的用户；请检查用户名或改用数字 ID。"
        );
        return true;
      }
    } else if (topicUserId) {
      targetId = String(topicUserId);
    } else {
      await reply(`请提供用户名或 ID，例如：${command} 123456789 或 ${command} @用户名`);
      return true;
    }

    if (!/^\d+$/.test(targetId)) {
      await reply("无法识别用户 ID，请检查目标用户。");
      return true;
    }

    if (command === "/ban") {
      await banUser(targetId, {
        reason: "管理员手动封禁",
        // 管理员引用某条消息发 /ban 时，把被引用消息记为原文。
        text: message.reply_to_message?.text || message.reply_to_message?.caption || "",
        source: "manual"
      }, env);
      const profile = await getProfile(env,targetId);
      await refreshCards(env,targetId,await loadUserState(env,targetId)).catch(()=>{});
      if (profile) await notifyBan(env,targetId,profile.language).catch(()=>{});
      let label = `用户 ID：${targetId}`;
      if (profile) {
        label = [
          `昵称：${profile.display || "未设置"}`,
          `用户名：${profile.username ? "@" + profile.username : "未设置"}`,
          `用户 ID：${targetId}`
        ].join("\n");
      }
      await reply(`🚫 已封禁用户\n${label}`);
    } else {
      await unbanUser(targetId, env);
      await refreshCards(env,targetId,await loadUserState(env,targetId)).catch(()=>{});
      await reply(`✅ 已解除用户 ${targetId} 的封禁。`);
    }
    return true;
  }

  if (command === "/banned") {
    // 不带参数：名单分页，每页 20 个 ID，超过一页带翻页按钮。
    if (!arg) {
      const listed = await buildBannedListPage(1, env);
      await reply(listed.text, listed.replyMarkup);
      return true;
    }
    // 带 ID 或 @用户名：封禁详情（时间、原因、原文、主页按钮）。
    const targetId = await resolveUserId(arg, env);
    if (!targetId) {
      await reply(
        `无法找到用户：${arg}\n` +
        "用户名方式仅支持曾经向机器人发送过消息、已保存资料的用户；请检查用户名或改用数字 ID。"
      );
      return true;
    }
    if (!(await isBanned(targetId, env))) {
      await reply(`用户 ${targetId} 不在封禁名单里。`);
      return true;
    }
    const info = await getBanInfo(targetId, env);
    let nickname = "未设置";
    let username = "未设置";
    const profile = await getProfile(env, targetId);
    if (profile) {
      nickname = profile.display || "未设置";
      username = profile.username ? "@" + profile.username : "未设置";
    }
    const original = info?.text
      ? (info.text.length > 1000 ? info.text.slice(0, 1000) + "…" : info.text)
      : "无记录";
    await reply([
      "🚫 封禁详情",
      `用户 ID：${targetId}`,
      `昵称：${nickname}`,
      `用户名：${username}`,
      `封禁时间：${info ? formatBanTime(info.time) : "无记录（记录功能上线前封禁）"}`,
      `封禁原因：${info?.reason || "无记录（记录功能上线前封禁）"}`,
      `当时原文：${original}`
    ].join("\n"), await cardButtons(env,targetId,(await loadUserState(env,targetId))?.topicThreadId,true));
    return true;
  }

  if (command === "/silent_ban_on") {
    await setSilentBanEnabled(true, env);
    await reply("🔕 静默封禁已开启：自动封禁时不再发提醒，封禁记录用 /banned 查看。");
    return true;
  }

  if (command === "/silent_ban_off") {
    await setSilentBanEnabled(false, env);
    await reply("🔔 静默封禁已关闭：自动封禁时会在话题里提醒。");
    return true;
  }

  if (command === "/antispam") {
    const panel = await buildAntispamPanel(env);
    await reply(panel.text, panel.replyMarkup);
    return true;
  }

  if (command === "/addword") {
    if (!arg) {
      await reply("用法：/addword 关键词");
      return true;
    }
    const words = await getWords(env);
    if (!words.some(word => String(word).toLowerCase() === arg.toLowerCase())) {
      words.push(arg);
      await env.BOT_DATA.put("config:blocked_words", JSON.stringify(words));
      invalidateConfig(env, "blocked_words");
      await reply(`✅ 已添加屏蔽词：${arg}`);
    } else {
      await reply(`屏蔽词已存在：${arg}`);
    }
    return true;
  }

  if (command === "/delword") {
    if (!arg) {
      await reply("用法：/delword 关键词");
      return true;
    }
    const words = (await getWords(env)).filter(
      word => String(word).toLowerCase() !== arg.toLowerCase()
    );
    await env.BOT_DATA.put("config:blocked_words", JSON.stringify(words));
    invalidateConfig(env, "blocked_words");
    await reply(`✅ 已删除屏蔽词：${arg}`);
    return true;
  }

  if (command === "/words") {
    const words = await getWords(env);
    await reply(words.length
      ? `📚 屏蔽词列表（共 ${words.length} 个）：\n${words.map((word, index) => `${index + 1}. ${word}`).join("\n")}`
      : "屏蔽词列表为空。");
    return true;
  }

  if (command === "/filter_on") {
    await env.BOT_DATA.put("config:filter_enabled", "1");
    invalidateConfig(env, "filter_enabled");
    await reply("✅ 关键词过滤已开启。");
    return true;
  }

  if (command === "/filter_off") {
    await env.BOT_DATA.put("config:filter_enabled", "0");
    invalidateConfig(env, "filter_enabled");
    await reply("⏸ 关键词过滤已关闭。");
    return true;
  }

  if (command === "/spam_set") {
    const match = arg.match(/^(\d+[smhd])\s+(\d+)(?:\s+(\d+[smhd]))?$/i);
    if (!match) {
      await reply("用法：/spam_set 1m 5 10m\n含义：1 分钟内发 5 条消息，禁言 10 分钟。\n禁言时长可省略，省略 = 永久禁言，如 /spam_set 1m 5。\n时间单位：s 秒、m 分钟、h 小时、d 天；最大 30 天。");
      return true;
    }

    const windowMs = parseDuration(match[1]);
    const threshold = Number(match[2]);
    const muteMs = match[3] ? parseDuration(match[3]) : 0;
    if (!windowMs || muteMs === null || !Number.isSafeInteger(threshold) || threshold < 2 || threshold > 1000) {
      await reply("规则无效：时间窗口与禁言时长最大 30 天，触发次数必须为 2 至 1000。");
      return true;
    }

    const old = await getSpamConfig(env);
    await saveSpamConfig({
      enabled: old.enabled,
      windowMs,
      threshold,
      muteMs
    }, env);

    await reply(
      `✅ 刷屏禁言规则已设置\n${formatDuration(windowMs)} 内发送 ${threshold} 条消息，禁言 ${muteMs > 0 ? formatDuration(muteMs) : "永久"}。\n当前状态：${old.enabled ? "已开启" : "未开启"}`
    );
    return true;
  }

  if (command === "/spam_on") {
    const config = await getSpamConfig(env);
    config.enabled = true;
    await saveSpamConfig(config, env);
    await reply("✅ 刷屏禁言已开启。");
    return true;
  }

  if (command === "/spam_off") {
    const config = await getSpamConfig(env);
    config.enabled = false;
    await saveSpamConfig(config, env);
    await reply("⏸ 刷屏禁言已关闭；已生效的禁言不会自动解除，可用 /spam_reset 解除。");
    return true;
  }

  if (command === "/spam_reset") {
    const target = arg || topicUserId || "";
    if (!target) {
      await reply("用法：/spam_reset 用户ID 或 @用户名（在用户话题里发可省略参数）");
      return true;
    }

    const targetId = await resolveUserId(target, env);
    if (!targetId) {
      await reply(`无法找到用户：${target}\n请确认该用户曾向机器人发送过消息，且用户名正确。`);
      return true;
    }

    await clearSpamState(targetId, env);
    await reply(`✅ 已清空用户 ${targetId} 的刷屏计数，并解除其禁言（如有）。`);
    return true;
  }

  return false;
}

