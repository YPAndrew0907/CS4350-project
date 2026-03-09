require("dotenv").config();

const path = require("path");

const cookieParser = require("cookie-parser");
const express = require("express");
const session = require("express-session");

const {
  RANDOMIZATION_BLOCK_SIZE,
  createParticipant,
  getAdminSummary,
  getAllEventRows,
  getParticipantById,
  getParticipantSummaries,
  getResponsesForParticipant,
  logEvents,
  logServerEvent,
  markParticipantCompleted,
  parseJsonOrNull,
  refreshAllDerivedMetrics,
  refreshDerivedMetrics,
  saveDebriefDecision,
  saveResponse,
  ensureParticipantStarted
} = require("./db");
const {
  QUESTIONS,
  QUESTION_IDS,
  getFirstIncompleteQuestionId,
  getNextQuestionId,
  getPreviousQuestionId,
  getQuestionById,
  getQuestionIndex
} = require("./survey");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const COOKIE_SECRET = process.env.COOKIE_SECRET || "change-me-cookie-secret";
const SESSION_SECRET = process.env.SESSION_SECRET || "change-me-session-secret";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "change-me-admin-password";
const IS_PRODUCTION = process.env.NODE_ENV === "production";

// This constant intentionally lives near the top of the file because the bad UI
// response mode is part of the study configuration and should be easy to find.
const BAD_RESPONSE_MODE = process.env.BAD_RESPONSE_MODE || "tiny-radio";

const SUPPORTED_BAD_RESPONSE_MODES = new Set(["tiny-radio", "typed-code"]);
const EFFECTIVE_BAD_RESPONSE_MODE = SUPPORTED_BAD_RESPONSE_MODES.has(BAD_RESPONSE_MODE)
  ? BAD_RESPONSE_MODE
  : "tiny-radio";

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

if (IS_PRODUCTION) {
  app.set("trust proxy", 1);
}

app.use(express.urlencoded({ extended: true }));
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser(COOKIE_SECRET));
app.use(
  session({
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: IS_PRODUCTION
    }
  })
);
app.get("/favicon.ico", (req, res) => res.status(204).end());
app.get("/healthz", (req, res) => {
  return res.status(200).json({ ok: true });
});
app.use("/public", express.static(path.join(__dirname, "public")));

app.use((req, res, next) => {
  res.locals.appTitle = "AI Tool Usage Survey Among NEU Students";
  next();
});

function isEligibleViewport(width, height) {
  return Number(width) >= 1024 && Number(height) >= 700;
}

function getParticipantFromRequest(req) {
  const participantId = req.signedCookies.participant_id;

  if (!participantId) {
    return null;
  }

  return getParticipantById(participantId);
}

function setParticipantCookies(res, participant) {
  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax",
    secure: IS_PRODUCTION,
    signed: true
  };

  res.cookie("participant_id", participant.participant_id, cookieOptions);
  res.cookie("study_condition", participant.condition, cookieOptions);
}

function clearParticipantCookies(res) {
  res.clearCookie("participant_id");
  res.clearCookie("study_condition");
}

function formatPageTitle(prefix) {
  return `${prefix} | AI Tool Usage Survey Among NEU Students`;
}

function buildQuestionViewModel(question, response) {
  const parsedAnswer = response ? parseJsonOrNull(response.answer_json) : null;
  const existingValue =
    parsedAnswer && Object.prototype.hasOwnProperty.call(parsedAnswer, "value")
      ? parsedAnswer.value
      : "";
  const existingValues =
    parsedAnswer && parsedAnswer.values && typeof parsedAnswer.values === "object"
      ? parsedAnswer.values
      : {};
  const existingCode =
    parsedAnswer && Object.prototype.hasOwnProperty.call(parsedAnswer, "code")
      ? parsedAnswer.code
      : "";

  return {
    question,
    response,
    parsedAnswer,
    existingValue,
    existingValues,
    existingCode
  };
}

function getCurrentQuestionId(participant) {
  const responses = getResponsesForParticipant(participant.participant_id);
  return getFirstIncompleteQuestionId(responses);
}

function getFirstAllowedQuestionId(participant, requestedQuestionId) {
  const currentQuestionId = getCurrentQuestionId(participant);

  if (!currentQuestionId) {
    return null;
  }

  const currentIndex = getQuestionIndex(currentQuestionId);
  const requestedIndex = getQuestionIndex(requestedQuestionId);

  if (requestedIndex === -1) {
    return currentQuestionId;
  }

  return requestedIndex > currentIndex ? currentQuestionId : requestedQuestionId;
}

function getQuestionProgress(questionId) {
  return {
    current: getQuestionIndex(questionId) + 1,
    total: QUESTION_IDS.length
  };
}

function normalizeTextValue(value) {
  return typeof value === "string" ? value.trim() : "";
}

function codeForIndex(index) {
  return String.fromCharCode(65 + index);
}

function normalizeSingleChoiceAnswer(question, requestBody) {
  if (EFFECTIVE_BAD_RESPONSE_MODE === "typed-code" && requestBody.condition === "bad") {
    const typedCode = normalizeTextValue(requestBody.typed_code).toUpperCase();
    const optionIndex = question.options.findIndex(
      (_, index) => codeForIndex(index) === typedCode
    );

    if (!typedCode || optionIndex === -1) {
      return {
        error: "Please enter one of the listed option codes before continuing."
      };
    }

    return {
      answerJson: {
        type: "single_choice",
        value: question.options[optionIndex],
        code: typedCode
      },
      answerText: question.options[optionIndex],
      finalCharCount: question.options[optionIndex].length
    };
  }

  const choice = normalizeTextValue(requestBody.choice);

  if (!choice || !question.options.includes(choice)) {
    return {
      error: "Please select one option before continuing."
    };
  }

  return {
    answerJson: {
      type: "single_choice",
      value: choice
    },
    answerText: choice,
    finalCharCount: choice.length
  };
}

function normalizeOpenTextMetrics(metricsJson, fieldNames) {
  const parsedMetrics = parseJsonOrNull(metricsJson);
  const metricsByField = {};

  fieldNames.forEach((fieldName) => {
    metricsByField[fieldName] = {
      keystrokes: 0,
      backspaces: 0,
      pastes: 0,
      focusCount: 0,
      blurCount: 0,
      timeToFirstKeyMs: null
    };
  });

  if (!parsedMetrics || typeof parsedMetrics !== "object") {
    return metricsByField;
  }

  fieldNames.forEach((fieldName) => {
    if (!parsedMetrics[fieldName] || typeof parsedMetrics[fieldName] !== "object") {
      return;
    }

    const source = parsedMetrics[fieldName];
    metricsByField[fieldName] = {
      keystrokes: Number(source.keystrokes || 0),
      backspaces: Number(source.backspaces || 0),
      pastes: Number(source.pastes || 0),
      focusCount: Number(source.focusCount || 0),
      blurCount: Number(source.blurCount || 0),
      timeToFirstKeyMs:
        source.timeToFirstKeyMs === null || source.timeToFirstKeyMs === undefined
          ? null
          : Number(source.timeToFirstKeyMs)
    };
  });

  return metricsByField;
}

function normalizeOpenTextAnswer(question, requestBody) {
  const value = normalizeTextValue(requestBody.answer_text);

  if (!value) {
    return {
      error: "Please enter a response before continuing."
    };
  }

  const metricsByField = normalizeOpenTextMetrics(requestBody.field_metrics_json, ["answer_text"]);

  return {
    answerJson: {
      type: "open_text",
      value,
      metrics: metricsByField.answer_text
    },
    answerText: value,
    finalCharCount: value.length
  };
}

function normalizeDualOpenTextAnswer(question, requestBody) {
  const benefit = normalizeTextValue(requestBody.biggest_benefit);
  const drawback = normalizeTextValue(requestBody.biggest_drawback);

  if (!benefit || !drawback) {
    return {
      error: "Please complete both text fields before continuing."
    };
  }

  const metricsByField = normalizeOpenTextMetrics(requestBody.field_metrics_json, [
    "biggest_benefit",
    "biggest_drawback"
  ]);

  return {
    answerJson: {
      type: "dual_open_text",
      values: {
        biggest_benefit: benefit,
        biggest_drawback: drawback
      },
      metrics: metricsByField
    },
    answerText: `Biggest benefit: ${benefit}\nBiggest drawback: ${drawback}`,
    finalCharCount: benefit.length + drawback.length
  };
}

function normalizeAnswer(question, requestBody) {
  if (question.type === "single_choice") {
    return normalizeSingleChoiceAnswer(question, requestBody);
  }

  if (question.type === "open_text") {
    return normalizeOpenTextAnswer(question, requestBody);
  }

  if (question.type === "dual_open_text") {
    return normalizeDualOpenTextAnswer(question, requestBody);
  }

  return {
    error: "Unsupported question type."
  };
}

function requireParticipant(req, res, next) {
  const participant = getParticipantFromRequest(req);

  if (!participant) {
    return res.redirect("/");
  }

  req.participant = participant;
  return next();
}

function requireAdmin(req, res, next) {
  if (!req.session.isAdmin) {
    return res.redirect("/admin/login");
  }

  return next();
}

function renderQuestionPage(req, res, options = {}) {
  const participant = options.participant || req.participant;
  const question = options.question || getQuestionById(req.params.questionId);
  const responses = options.responses || getResponsesForParticipant(participant.participant_id);
  const response = responses[question.id] || null;
  const questionModel = buildQuestionViewModel(question, response);
  const progress = getQuestionProgress(question.id);

  return res.status(options.statusCode || 200).render("survey", {
    badResponseMode: EFFECTIVE_BAD_RESPONSE_MODE,
    condition: participant.condition,
    errorMessage: options.errorMessage || "",
    pageTitle: formatPageTitle(`Question ${progress.current} of ${progress.total}`),
    participant,
    previousQuestionId: getPreviousQuestionId(question.id),
    progress,
    question,
    questionModel
  });
}

function sanitizeIncomingEvents(body) {
  if (Array.isArray(body)) {
    return body;
  }

  if (body && Array.isArray(body.events)) {
    return body.events;
  }

  return [];
}

function participantTableToCsv(rows) {
  const columns = [
    "participant_id",
    "created_at",
    "consented_at",
    "condition",
    "bad_response_mode",
    "started_at",
    "completed_at",
    "debriefed_at",
    "debrief_decision",
    "withdrawn",
    "viewport_width",
    "viewport_height",
    "language",
    "timezone",
    "total_time_ms",
    "hidden_time_ms",
    "active_time_ms",
    "total_clicks",
    "answer_clicks",
    "near_miss_clicks",
    "validation_errors",
    "backtrack_count",
    "answer_change_count",
    "time_to_first_action_ms",
    "long_task_count",
    "long_task_total_ms",
    "dom_content_loaded_ms",
    "load_event_end_ms"
  ];

  const escapeCsv = (value) => {
    if (value === null || value === undefined) {
      return "";
    }

    const stringValue = String(value);
    const escaped = stringValue.replace(/"/g, "\"\"");
    return /[",\n]/.test(escaped) ? `"${escaped}"` : escaped;
  };

  const lines = [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => escapeCsv(row[column])).join(","))
  ];

  return `${lines.join("\n")}\n`;
}

app.get("/", (req, res) => {
  const participant = getParticipantFromRequest(req);

  if (participant) {
    if (participant.completed_at) {
      return res.redirect("/complete");
    }

    const currentQuestionId = getCurrentQuestionId(participant) || QUESTION_IDS[0];
    return res.redirect(`/survey/${currentQuestionId}`);
  }

  return res.render("consent", {
    pageTitle: formatPageTitle("Consent"),
    randomizationBlockSize: RANDOMIZATION_BLOCK_SIZE
  });
});

app.get("/unsupported", (req, res) => {
  return res.render("unsupported", {
    pageTitle: formatPageTitle("Unsupported Device")
  });
});

app.post("/consent", (req, res) => {
  if (req.body.decision === "decline") {
    clearParticipantCookies(res);
    return res.render("declined", {
      pageTitle: formatPageTitle("Participation Declined")
    });
  }

  const hasConsented = req.body.consent === "yes";
  const viewportWidth = Number(req.body.viewport_width || 0);
  const viewportHeight = Number(req.body.viewport_height || 0);
  const language = normalizeTextValue(req.body.language) || req.acceptsLanguages()?.[0] || "";
  const timezone = normalizeTextValue(req.body.timezone) || "";

  if (!hasConsented || !isEligibleViewport(viewportWidth, viewportHeight)) {
    return res.redirect("/unsupported");
  }

  const participant = createParticipant({
    badResponseMode: EFFECTIVE_BAD_RESPONSE_MODE,
    language,
    timezone,
    userAgent: req.get("user-agent") || "",
    viewportWidth,
    viewportHeight
  });

  setParticipantCookies(res, participant);

  return res.redirect(`/survey/${QUESTION_IDS[0]}`);
});

app.get("/survey/:questionId", requireParticipant, (req, res) => {
  const question = getQuestionById(req.params.questionId);

  if (!question) {
    return res.redirect("/");
  }

  if (req.participant.completed_at) {
    return res.redirect("/complete");
  }

  ensureParticipantStarted(req.participant.participant_id);
  req.participant = getParticipantById(req.participant.participant_id);

  const allowedQuestionId = getFirstAllowedQuestionId(req.participant, question.id);

  if (allowedQuestionId !== question.id) {
    return res.redirect(`/survey/${allowedQuestionId}`);
  }

  return renderQuestionPage(req, res, {
    participant: req.participant,
    question
  });
});

app.post("/survey/:questionId", requireParticipant, (req, res) => {
  const question = getQuestionById(req.params.questionId);

  if (!question) {
    return res.redirect("/");
  }

  if (req.participant.completed_at) {
    return res.redirect("/complete");
  }

  const navigation = req.body.navigation === "back" ? "back" : "next";

  if (navigation === "back") {
    const previousQuestionId = getPreviousQuestionId(question.id);
    return res.redirect(previousQuestionId ? `/survey/${previousQuestionId}` : "/");
  }

  const normalizedAnswer = normalizeAnswer(question, {
    ...req.body,
    condition: req.participant.condition
  });

  if (normalizedAnswer.error) {
    logServerEvent(req.participant.participant_id, {
      eventType: "validation_error",
      pageName: question.id,
      questionId: question.id,
      payload: {
        message: normalizedAnswer.error,
        source: "server"
      }
    });

    return renderQuestionPage(req, res, {
      errorMessage: normalizedAnswer.error,
      participant: req.participant,
      question,
      statusCode: 400
    });
  }

  const savedResponse = saveResponse(
    req.participant.participant_id,
    question.id,
    normalizedAnswer
  );

  logServerEvent(req.participant.participant_id, {
    eventType: "answer_saved",
    pageName: question.id,
    questionId: question.id,
    payload: {
      answer_change_count: Number(savedResponse.answer_change_count || 0),
      final_char_count: normalizedAnswer.finalCharCount
    }
  });

  const nextQuestionId = getNextQuestionId(question.id);

  if (nextQuestionId) {
    return res.redirect(`/survey/${nextQuestionId}`);
  }

  markParticipantCompleted(req.participant.participant_id);
  logServerEvent(req.participant.participant_id, {
    eventType: "survey_complete",
    pageName: "complete",
    payload: {
      total_questions: QUESTIONS.length
    }
  });
  refreshDerivedMetrics(req.participant.participant_id);

  return res.redirect("/complete");
});

app.get("/complete", requireParticipant, (req, res) => {
  const participant = getParticipantById(req.participant.participant_id);

  if (!participant.completed_at) {
    const currentQuestionId = getCurrentQuestionId(participant) || QUESTION_IDS[0];
    return res.redirect(`/survey/${currentQuestionId}`);
  }

  return res.render("complete", {
    pageTitle: formatPageTitle("Debrief"),
    participant
  });
});

app.post("/debrief", requireParticipant, (req, res) => {
  const participant = getParticipantById(req.participant.participant_id);

  if (!participant.completed_at) {
    const currentQuestionId = getCurrentQuestionId(participant) || QUESTION_IDS[0];
    return res.redirect(`/survey/${currentQuestionId}`);
  }

  const decision = req.body.debrief_decision === "withdraw" ? "withdraw" : "keep";
  const updatedParticipant = saveDebriefDecision(participant.participant_id, decision);

  logServerEvent(updatedParticipant.participant_id, {
    eventType: decision === "withdraw" ? "debrief_withdraw" : "debrief_keep",
    pageName: "complete",
    payload: {
      decision
    }
  });

  refreshDerivedMetrics(updatedParticipant.participant_id);

  return res.redirect("/complete");
});

app.post("/api/events", requireParticipant, (req, res) => {
  const events = sanitizeIncomingEvents(req.body);
  logEvents(req.participant.participant_id, events);
  return res.status(204).end();
});

app.post("/api/events/beacon", requireParticipant, (req, res) => {
  const events = sanitizeIncomingEvents(req.body);
  logEvents(req.participant.participant_id, events);
  return res.status(204).end();
});

app.get("/admin/login", (req, res) => {
  return res.render("admin_login", {
    pageTitle: formatPageTitle("Admin Login"),
    errorMessage: ""
  });
});

app.post("/admin/login", (req, res) => {
  const password = normalizeTextValue(req.body.password);

  if (password !== ADMIN_PASSWORD) {
    return res.status(401).render("admin_login", {
      pageTitle: formatPageTitle("Admin Login"),
      errorMessage: "Incorrect password."
    });
  }

  req.session.isAdmin = true;
  return res.redirect("/admin");
});

app.get("/admin", requireAdmin, (req, res) => {
  refreshAllDerivedMetrics();

  return res.render("admin", {
    pageTitle: formatPageTitle("Admin Dashboard"),
    participants: getParticipantSummaries(true),
    summary: getAdminSummary()
  });
});

app.get("/admin/export/participants.csv", requireAdmin, (req, res) => {
  refreshAllDerivedMetrics();
  const includeWithdrawn = req.query.includeWithdrawn === "1";
  const rows = getParticipantSummaries(includeWithdrawn);
  const csv = participantTableToCsv(rows);

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=\"participants.csv\"");
  return res.send(csv);
});

app.get("/admin/export/events.jsonl", requireAdmin, (req, res) => {
  const rows = getAllEventRows();
  const jsonl = rows.map((row) => JSON.stringify(row)).join("\n");

  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Content-Disposition", "attachment; filename=\"events.jsonl\"");
  return res.send(jsonl.length > 0 ? `${jsonl}\n` : "");
});

app.use((req, res) => {
  return res.status(404).render("unsupported", {
    pageTitle: formatPageTitle("Page Not Found")
  });
});

app.listen(PORT, () => {
  console.log(`Survey server running on http://localhost:${PORT}`);
});
