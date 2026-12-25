const TELEGRAM_MAX_LENGTH = 4096;
const TRUNCATION_NOTICE = "\n\n... [Message truncated]";
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function formatCairoTime(date = new Date()) {
  return date.toLocaleString("en-US", {
    timeZone: "Africa/Cairo",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

function truncateToCodeUnits(text, maxLength) {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;
  let result = text.slice(0, maxLength);
  const lastCode = result.charCodeAt(result.length - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    result = result.slice(0, -1);
  }
  return result;
}

function buildTelegramTemplate({ name, email, subject, message, time }) {
  return [
    "🚀 NEW PORTFOLIO CONTACT MESSAGE",
    "",
    "👤 Name:",
    name,
    "",
    "📧 Email:",
    email,
    "",
    "📌 Subject:",
    subject,
    "",
    "💬 Message:",
    message,
    "",
    "🕒 Received At:",
    time,
    "",
    "━━━━━━━━━━━━━━━━━━",
    "",
    "📬 Source: Portfolio Contact Form",
  ].join("\n");
}

function formatTelegramMessage({ name, email, subject, message }) {
  const time = formatCairoTime();
  const normalizedMessage = message.replace(/\r\n/g, "\n").trim();

  let safeFields = {
    name: name.trim(),
    email: email.trim(),
    subject: subject.trim(),
    message: normalizedMessage,
    time,
  };

  let text = buildTelegramTemplate(safeFields);
  if (text.length <= TELEGRAM_MAX_LENGTH) {
    return text;
  }

  // Reserve room for the message if header fields are unusually long.
  safeFields.name = truncateToCodeUnits(safeFields.name, 200);
  safeFields.email = truncateToCodeUnits(safeFields.email, 254);
  safeFields.subject = truncateToCodeUnits(safeFields.subject, 300);

  text = buildTelegramTemplate(safeFields);
  if (text.length <= TELEGRAM_MAX_LENGTH) {
    return text;
  }

  const baseLength = buildTelegramTemplate({ ...safeFields, message: "" }).length;
  const availableForMessage =
    TELEGRAM_MAX_LENGTH - baseLength - TRUNCATION_NOTICE.length;

  safeFields.message =
    availableForMessage > 0
      ? `${truncateToCodeUnits(normalizedMessage, availableForMessage)}${TRUNCATION_NOTICE}`
      : truncateToCodeUnits(normalizedMessage, Math.max(0, TELEGRAM_MAX_LENGTH - baseLength));

  text = buildTelegramTemplate(safeFields);
  return truncateToCodeUnits(text, TELEGRAM_MAX_LENGTH);
}

function parseRequestBody(rawBody) {
  if (typeof rawBody === "string") {
    try {
      const parsed = JSON.parse(rawBody);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed
        : null;
    } catch {
      return null;
    }
  }

  if (rawBody && typeof rawBody === "object" && !Array.isArray(rawBody)) {
    return rawBody;
  }

  return null;
}

function validateFields(body) {
  const requiredFields = ["name", "email", "subject", "message"];
  for (const field of requiredFields) {
    if (typeof body[field] !== "string" || !body[field].trim()) {
      return `Invalid or missing field: ${field}`;
    }
  }

  if (!EMAIL_REGEX.test(body.email.trim())) {
    return "Invalid email address";
  }

  return null;
}

function isAppsScriptFailure(responseText) {
  try {
    const parsed = JSON.parse(responseText);
    if (parsed && typeof parsed === "object") {
      return (
        parsed.success === false ||
        parsed.result === "error" ||
        parsed.status === "error"
      );
    }
  } catch {
    // Plain-text responses from Apps Script are valid and treated as accepted.
  }
  return false;
}

async function sendTelegramNotification(fields) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token || !chatId) {
    console.error(
      "Telegram notification skipped: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not configured."
    );
    return false;
  }

  try {
    const telegramURL = `https://api.telegram.org/bot${token}/sendMessage`;
    const telegramResponse = await fetch(telegramURL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        chat_id: chatId,
        text: formatTelegramMessage(fields),
      }),
    });

    let telegramResult = null;
    try {
      telegramResult = await telegramResponse.json();
    } catch {
      telegramResult = null;
    }

    if (!telegramResponse.ok || telegramResult?.ok !== true) {
      console.error("Telegram notification failed:", {
        status: telegramResponse.status,
        ok: telegramResult?.ok,
        description: telegramResult?.description,
      });
      return false;
    }

    return true;
  } catch (error) {
    console.error("Telegram notification error:", error?.message || error);
    return false;
  }
}

export default async function handler(req, res) {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({
        success: false,
        sheetSaved: false,
        telegramNotified: false,
        error: "Method not allowed",
      });
    }

    const body = parseRequestBody(req.body);
    if (!body) {
      return res.status(400).json({
        success: false,
        sheetSaved: false,
        telegramNotified: false,
        error: "Invalid request body",
      });
    }

    const validationError = validateFields(body);
    if (validationError) {
      return res.status(400).json({
        success: false,
        sheetSaved: false,
        telegramNotified: false,
        error: validationError,
      });
    }

    const scriptURL = process.env.GOOGLE_SCRIPT_URL;
    if (!scriptURL) {
      console.error("Google Sheets submission failed: GOOGLE_SCRIPT_URL is not configured.");
      return res.status(500).json({
        success: false,
        sheetSaved: false,
        telegramNotified: false,
        error: "Submission service is not configured.",
      });
    }

    const response = await fetch(scriptURL, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain;charset=utf-8",
      },
      body: JSON.stringify(body),
    });

    const data = await response.text();

    if (!response.ok || isAppsScriptFailure(data)) {
      console.error("Google Sheets submission failed:", {
        status: response.status,
      });
      return res.status(502).json({
        success: false,
        sheetSaved: false,
        telegramNotified: false,
        error: "Failed to save message.",
      });
    }

    const telegramNotified = await sendTelegramNotification({
      name: body.name,
      email: body.email,
      subject: body.subject,
      message: body.message,
    });

    return res.status(200).json({
      success: true,
      sheetSaved: true,
      telegramNotified,
      data,
    });
  } catch (error) {
    console.error("Contact form submission error:", error?.message || error);
    return res.status(500).json({
      success: false,
      sheetSaved: false,
      telegramNotified: false,
      error: "Failed to send message.",
    });
  }
}