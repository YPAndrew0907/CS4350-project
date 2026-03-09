const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");

const Database = require("better-sqlite3");

const DEFAULT_DB_FILE = path.join(__dirname, "data", "study.sqlite");
const RANDOMIZATION_BLOCK_SIZE = 4;
const RANDOMIZATION_TEMPLATE = ["good", "good", "bad", "bad"];

function ensureDirectoryForFile(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function createDatabase() {
  const dbFile = process.env.DB_FILE
    ? path.resolve(__dirname, process.env.DB_FILE)
    : DEFAULT_DB_FILE;

  ensureDirectoryForFile(dbFile);

  const db = new Database(dbFile);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  db.exec(`
    CREATE TABLE IF NOT EXISTS participants (
      participant_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      consented_at TEXT NOT NULL,
      condition TEXT NOT NULL,
      bad_response_mode TEXT NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      debriefed_at TEXT,
      debrief_decision TEXT,
      withdrawn INTEGER DEFAULT 0,
      viewport_width INTEGER,
      viewport_height INTEGER,
      user_agent TEXT,
      language TEXT,
      timezone TEXT
    );

    CREATE TABLE IF NOT EXISTS responses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      participant_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      answer_json TEXT NOT NULL,
      answer_text TEXT,
      first_answered_at TEXT,
      last_answered_at TEXT,
      answer_change_count INTEGER DEFAULT 0,
      final_char_count INTEGER DEFAULT 0,
      UNIQUE(participant_id, question_id),
      FOREIGN KEY (participant_id) REFERENCES participants(participant_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      participant_id TEXT,
      question_id TEXT,
      page_name TEXT,
      client_ts_ms REAL,
      server_received_at TEXT NOT NULL,
      event_type TEXT NOT NULL,
      target_id TEXT,
      x REAL,
      y REAL,
      payload_json TEXT,
      FOREIGN KEY (participant_id) REFERENCES participants(participant_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS derived_metrics (
      participant_id TEXT PRIMARY KEY,
      total_time_ms REAL,
      hidden_time_ms REAL,
      active_time_ms REAL,
      total_clicks INTEGER,
      answer_clicks INTEGER,
      near_miss_clicks INTEGER,
      validation_errors INTEGER,
      backtrack_count INTEGER,
      answer_change_count INTEGER,
      time_to_first_action_ms REAL,
      long_task_count INTEGER,
      long_task_total_ms REAL,
      dom_content_loaded_ms REAL,
      load_event_end_ms REAL,
      FOREIGN KEY (participant_id) REFERENCES participants(participant_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS randomization_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      block_id INTEGER NOT NULL,
      position_in_block INTEGER NOT NULL,
      condition TEXT NOT NULL,
      assigned_participant_id TEXT,
      created_at TEXT NOT NULL,
      assigned_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_responses_participant_id ON responses (participant_id);
    CREATE INDEX IF NOT EXISTS idx_events_participant_id ON events (participant_id);
    CREATE INDEX IF NOT EXISTS idx_events_event_type ON events (event_type);
    CREATE INDEX IF NOT EXISTS idx_randomization_queue_assigned ON randomization_queue (assigned_participant_id);
  `);

  return db;
}

const db = createDatabase();

function nowIso() {
  return new Date().toISOString();
}

function parseJsonOrNull(value) {
  if (!value) {
    return null;
  }

  try {
    return JSON.parse(value);
  } catch (error) {
    return null;
  }
}

function shuffle(values) {
  const cloned = [...values];

  for (let index = cloned.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(Math.random() * (index + 1));
    [cloned[index], cloned[swapIndex]] = [cloned[swapIndex], cloned[index]];
  }

  return cloned;
}

function ensureRandomizationBlock() {
  const nextAssignment = db
    .prepare(
      `
        SELECT id
        FROM randomization_queue
        WHERE assigned_participant_id IS NULL
        ORDER BY id ASC
        LIMIT 1
      `
    )
    .get();

  if (nextAssignment) {
    return;
  }

  const row = db
    .prepare("SELECT COALESCE(MAX(block_id), 0) AS max_block_id FROM randomization_queue")
    .get();
  const blockId = Number(row.max_block_id) + 1;
  const createdAt = nowIso();
  const assignments = shuffle(RANDOMIZATION_TEMPLATE);
  const insertAssignment = db.prepare(`
    INSERT INTO randomization_queue (
      block_id,
      position_in_block,
      condition,
      assigned_participant_id,
      created_at,
      assigned_at
    ) VALUES (?, ?, ?, NULL, ?, NULL)
  `);

  assignments.forEach((condition, index) => {
    insertAssignment.run(blockId, index + 1, condition, createdAt);
  });
}

const createParticipant = db.transaction((participantData) => {
  ensureRandomizationBlock();

  const assignment = db
    .prepare(
      `
        SELECT id, condition
        FROM randomization_queue
        WHERE assigned_participant_id IS NULL
        ORDER BY id ASC
        LIMIT 1
      `
    )
    .get();

  const participantId = randomUUID();
  const timestamp = nowIso();

  db.prepare(
    `
      INSERT INTO participants (
        participant_id,
        created_at,
        consented_at,
        condition,
        bad_response_mode,
        started_at,
        completed_at,
        debriefed_at,
        debrief_decision,
        withdrawn,
        viewport_width,
        viewport_height,
        user_agent,
        language,
        timezone
      )
      VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, ?, ?, ?, ?, ?)
    `
  ).run(
    participantId,
    timestamp,
    timestamp,
    assignment.condition,
    participantData.badResponseMode,
    participantData.viewportWidth,
    participantData.viewportHeight,
    participantData.userAgent,
    participantData.language,
    participantData.timezone
  );

  db.prepare(
    `
      UPDATE randomization_queue
      SET assigned_participant_id = ?, assigned_at = ?
      WHERE id = ?
    `
  ).run(participantId, timestamp, assignment.id);

  return getParticipantById(participantId);
});

function getParticipantById(participantId) {
  return (
    db
      .prepare("SELECT * FROM participants WHERE participant_id = ?")
      .get(participantId) || null
  );
}

function getAllParticipants() {
  return db
    .prepare("SELECT * FROM participants ORDER BY created_at DESC")
    .all();
}

function ensureParticipantStarted(participantId) {
  const timestamp = nowIso();

  db.prepare(
    `
      UPDATE participants
      SET started_at = COALESCE(started_at, ?)
      WHERE participant_id = ?
    `
  ).run(timestamp, participantId);

  return getParticipantById(participantId);
}

function markParticipantCompleted(participantId) {
  const timestamp = nowIso();

  db.prepare(
    `
      UPDATE participants
      SET completed_at = COALESCE(completed_at, ?)
      WHERE participant_id = ?
    `
  ).run(timestamp, participantId);

  return getParticipantById(participantId);
}

function saveDebriefDecision(participantId, decision) {
  const timestamp = nowIso();
  const withdrawn = decision === "withdraw" ? 1 : 0;

  db.prepare(
    `
      UPDATE participants
      SET debrief_decision = ?,
          debriefed_at = ?,
          withdrawn = ?
      WHERE participant_id = ?
    `
  ).run(decision, timestamp, withdrawn, participantId);

  return getParticipantById(participantId);
}

function getResponse(participantId, questionId) {
  return (
    db
      .prepare(
        `
          SELECT *
          FROM responses
          WHERE participant_id = ? AND question_id = ?
        `
      )
      .get(participantId, questionId) || null
  );
}

function getResponsesForParticipant(participantId) {
  const rows = db
    .prepare(
      `
        SELECT *
        FROM responses
        WHERE participant_id = ?
        ORDER BY id ASC
      `
    )
    .all(participantId);

  return rows.reduce((accumulator, row) => {
    accumulator[row.question_id] = row;
    return accumulator;
  }, {});
}

const saveResponse = db.transaction((participantId, questionId, responsePayload) => {
  const existing = getResponse(participantId, questionId);
  const timestamp = nowIso();
  const serializedAnswer = JSON.stringify(responsePayload.answerJson);

  if (!existing) {
    db.prepare(
      `
        INSERT INTO responses (
          participant_id,
          question_id,
          answer_json,
          answer_text,
          first_answered_at,
          last_answered_at,
          answer_change_count,
          final_char_count
        )
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      `
    ).run(
      participantId,
      questionId,
      serializedAnswer,
      responsePayload.answerText,
      timestamp,
      timestamp,
      responsePayload.finalCharCount
    );

    return getResponse(participantId, questionId);
  }

  const didChange =
    existing.answer_json !== serializedAnswer || existing.answer_text !== responsePayload.answerText;
  const nextAnswerChangeCount = didChange
    ? Number(existing.answer_change_count || 0) + 1
    : Number(existing.answer_change_count || 0);

  db.prepare(
    `
      UPDATE responses
      SET answer_json = ?,
          answer_text = ?,
          last_answered_at = ?,
          answer_change_count = ?,
          final_char_count = ?
      WHERE participant_id = ? AND question_id = ?
    `
  ).run(
    serializedAnswer,
    responsePayload.answerText,
    timestamp,
    nextAnswerChangeCount,
    responsePayload.finalCharCount,
    participantId,
    questionId
  );

  return getResponse(participantId, questionId);
});

function normalizeEvent(participantId, eventInput) {
  const payload =
    eventInput.payloadJson === undefined
      ? eventInput.payload || null
      : eventInput.payloadJson;

  return {
    participantId,
    questionId: eventInput.questionId || null,
    pageName: eventInput.pageName || null,
    clientTsMs:
      eventInput.clientTsMs === undefined || eventInput.clientTsMs === null
        ? null
        : Number(eventInput.clientTsMs),
    serverReceivedAt: nowIso(),
    eventType: eventInput.eventType,
    targetId: eventInput.targetId || null,
    x: eventInput.x === undefined || eventInput.x === null ? null : Number(eventInput.x),
    y: eventInput.y === undefined || eventInput.y === null ? null : Number(eventInput.y),
    payloadJson: payload === null ? null : JSON.stringify(payload)
  };
}

function logEvents(participantId, events) {
  if (!participantId || !Array.isArray(events) || events.length === 0) {
    return;
  }

  const insertEvent = db.prepare(
    `
      INSERT INTO events (
        participant_id,
        question_id,
        page_name,
        client_ts_ms,
        server_received_at,
        event_type,
        target_id,
        x,
        y,
        payload_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
  );

  const insertMany = db.transaction((normalizedEvents) => {
    normalizedEvents.forEach((eventRecord) => {
      insertEvent.run(
        eventRecord.participantId,
        eventRecord.questionId,
        eventRecord.pageName,
        eventRecord.clientTsMs,
        eventRecord.serverReceivedAt,
        eventRecord.eventType,
        eventRecord.targetId,
        eventRecord.x,
        eventRecord.y,
        eventRecord.payloadJson
      );
    });
  });

  insertMany(events.map((eventInput) => normalizeEvent(participantId, eventInput)));
}

function logServerEvent(participantId, eventInput) {
  logEvents(participantId, [{ ...eventInput, clientTsMs: null }]);
}

function getEventsForParticipant(participantId) {
  return db
    .prepare(
      `
        SELECT *
        FROM events
        WHERE participant_id = ?
        ORDER BY id ASC
      `
    )
    .all(participantId);
}

function getAllEventRows() {
  return db
    .prepare(
      `
        SELECT *
        FROM events
        ORDER BY id ASC
      `
    )
    .all();
}

function computeDerivedMetrics(participantId) {
  const participant = getParticipantById(participantId);

  if (!participant) {
    return null;
  }

  const responses = Object.values(getResponsesForParticipant(participantId));
  const events = getEventsForParticipant(participantId);
  const parsedEvents = events.map((eventRow) => ({
    ...eventRow,
    payload: parseJsonOrNull(eventRow.payload_json)
  }));

  const startedAtMs = participant.started_at ? Date.parse(participant.started_at) : null;
  const completedAtMs = participant.completed_at ? Date.parse(participant.completed_at) : null;
  const totalTimeMs =
    startedAtMs !== null && completedAtMs !== null ? completedAtMs - startedAtMs : null;

  let hiddenTimeMs = 0;
  let totalClicks = 0;
  let answerClicks = 0;
  let nearMissClicks = 0;
  let validationErrors = 0;
  let backtrackCount = 0;
  let longTaskCount = 0;
  let longTaskTotalMs = 0;
  let domContentLoadedSum = 0;
  let loadEventEndSum = 0;
  let loadMetricCount = 0;
  let firstImpressionTs = null;
  let firstActionTs = null;

  const actionEventTypes = new Set([
    "click",
    "option_select",
    "input_focus",
    "input_change",
    "next_click",
    "back_click"
  ]);

  parsedEvents.forEach((eventRow) => {
    const payload = eventRow.payload || {};

    if (eventRow.event_type === "page_view" || eventRow.event_type === "question_impression") {
      if (eventRow.client_ts_ms !== null) {
        firstImpressionTs =
          firstImpressionTs === null
            ? eventRow.client_ts_ms
            : Math.min(firstImpressionTs, eventRow.client_ts_ms);
      }
    }

    if (actionEventTypes.has(eventRow.event_type) && eventRow.client_ts_ms !== null) {
      firstActionTs =
        firstActionTs === null
          ? eventRow.client_ts_ms
          : Math.min(firstActionTs, eventRow.client_ts_ms);
    }

    if (eventRow.event_type === "click") {
      totalClicks += 1;

      if (payload.interaction_role === "answer") {
        answerClicks += 1;
      }
    }

    if (eventRow.event_type === "option_select" && payload.input_method === "keyboard") {
      answerClicks += 1;
    }

    if (eventRow.event_type === "near_miss_click") {
      nearMissClicks += 1;
    }

    if (eventRow.event_type === "validation_error") {
      validationErrors += 1;
    }

    if (eventRow.event_type === "back_click") {
      backtrackCount += 1;
    }

    if (eventRow.event_type === "visibility_visible") {
      hiddenTimeMs += Number(payload.hidden_duration_ms || 0);
    }

    if (eventRow.event_type === "long_task") {
      longTaskCount += 1;
      longTaskTotalMs += Number(payload.duration_ms || 0);
    }

    if (eventRow.event_type === "load_metrics") {
      if (typeof payload.dom_content_loaded_ms === "number") {
        domContentLoadedSum += payload.dom_content_loaded_ms;
      }

      if (typeof payload.load_event_end_ms === "number") {
        loadEventEndSum += payload.load_event_end_ms;
      }

      loadMetricCount += 1;
    }
  });

  const answerChangeCount = responses.reduce(
    (sum, responseRow) => sum + Number(responseRow.answer_change_count || 0),
    0
  );
  const activeTimeMs =
    totalTimeMs === null ? null : Math.max(0, totalTimeMs - Math.max(0, hiddenTimeMs));
  const timeToFirstActionMs =
    firstImpressionTs !== null && firstActionTs !== null
      ? Math.max(0, firstActionTs - firstImpressionTs)
      : null;

  return {
    participantId,
    totalTimeMs,
    hiddenTimeMs,
    activeTimeMs,
    totalClicks,
    answerClicks,
    nearMissClicks,
    validationErrors,
    backtrackCount,
    answerChangeCount,
    timeToFirstActionMs,
    longTaskCount,
    longTaskTotalMs,
    domContentLoadedMs: loadMetricCount > 0 ? domContentLoadedSum / loadMetricCount : null,
    loadEventEndMs: loadMetricCount > 0 ? loadEventEndSum / loadMetricCount : null
  };
}

function refreshDerivedMetrics(participantId) {
  const metrics = computeDerivedMetrics(participantId);

  if (!metrics) {
    return null;
  }

  db.prepare(
    `
      INSERT INTO derived_metrics (
        participant_id,
        total_time_ms,
        hidden_time_ms,
        active_time_ms,
        total_clicks,
        answer_clicks,
        near_miss_clicks,
        validation_errors,
        backtrack_count,
        answer_change_count,
        time_to_first_action_ms,
        long_task_count,
        long_task_total_ms,
        dom_content_loaded_ms,
        load_event_end_ms
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(participant_id) DO UPDATE SET
        total_time_ms = excluded.total_time_ms,
        hidden_time_ms = excluded.hidden_time_ms,
        active_time_ms = excluded.active_time_ms,
        total_clicks = excluded.total_clicks,
        answer_clicks = excluded.answer_clicks,
        near_miss_clicks = excluded.near_miss_clicks,
        validation_errors = excluded.validation_errors,
        backtrack_count = excluded.backtrack_count,
        answer_change_count = excluded.answer_change_count,
        time_to_first_action_ms = excluded.time_to_first_action_ms,
        long_task_count = excluded.long_task_count,
        long_task_total_ms = excluded.long_task_total_ms,
        dom_content_loaded_ms = excluded.dom_content_loaded_ms,
        load_event_end_ms = excluded.load_event_end_ms
    `
  ).run(
    metrics.participantId,
    metrics.totalTimeMs,
    metrics.hiddenTimeMs,
    metrics.activeTimeMs,
    metrics.totalClicks,
    metrics.answerClicks,
    metrics.nearMissClicks,
    metrics.validationErrors,
    metrics.backtrackCount,
    metrics.answerChangeCount,
    metrics.timeToFirstActionMs,
    metrics.longTaskCount,
    metrics.longTaskTotalMs,
    metrics.domContentLoadedMs,
    metrics.loadEventEndMs
  );

  return metrics;
}

function refreshAllDerivedMetrics() {
  const participants = getAllParticipants();

  participants.forEach((participant) => {
    refreshDerivedMetrics(participant.participant_id);
  });
}

function getParticipantSummaries(includeWithdrawn = true) {
  const query = `
    SELECT
      participants.*,
      derived_metrics.total_time_ms,
      derived_metrics.hidden_time_ms,
      derived_metrics.active_time_ms,
      derived_metrics.total_clicks,
      derived_metrics.answer_clicks,
      derived_metrics.near_miss_clicks,
      derived_metrics.validation_errors,
      derived_metrics.backtrack_count,
      derived_metrics.answer_change_count,
      derived_metrics.time_to_first_action_ms,
      derived_metrics.long_task_count,
      derived_metrics.long_task_total_ms,
      derived_metrics.dom_content_loaded_ms,
      derived_metrics.load_event_end_ms
    FROM participants
    LEFT JOIN derived_metrics
      ON participants.participant_id = derived_metrics.participant_id
    ${includeWithdrawn ? "" : "WHERE participants.withdrawn = 0"}
    ORDER BY participants.created_at DESC
  `;

  return db.prepare(query).all();
}

function getAdminSummary() {
  const consentedCount = db.prepare("SELECT COUNT(*) AS count FROM participants").get().count;
  const completedCount = db
    .prepare("SELECT COUNT(*) AS count FROM participants WHERE completed_at IS NOT NULL")
    .get().count;
  const withdrawnCount = db
    .prepare("SELECT COUNT(*) AS count FROM participants WHERE withdrawn = 1")
    .get().count;
  const perConditionRows = db
    .prepare(
      `
        SELECT condition, COUNT(*) AS count
        FROM participants
        GROUP BY condition
        ORDER BY condition ASC
      `
    )
    .all();

  const countsPerCondition = perConditionRows.reduce((accumulator, row) => {
    accumulator[row.condition] = row.count;
    return accumulator;
  }, {});

  return {
    consentedCount,
    completedCount,
    withdrawnCount,
    countsPerCondition
  };
}

module.exports = {
  RANDOMIZATION_BLOCK_SIZE,
  createParticipant,
  db,
  getAdminSummary,
  getAllEventRows,
  getAllParticipants,
  getEventsForParticipant,
  getParticipantById,
  getParticipantSummaries,
  getResponse,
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
};
