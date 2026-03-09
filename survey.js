const QUESTIONS = [
  {
    id: "q1",
    type: "single_choice",
    prompt: "What is your current academic level?",
    options: ["Undergraduate", "Master's", "PhD", "Other"]
  },
  {
    id: "q2",
    type: "single_choice",
    prompt: "On average, how much time do you spend using AI tools per day?",
    options: [
      "I do not use AI tools",
      "Less than 30 minutes",
      "30-60 minutes",
      "1-2 hours",
      "2-4 hours",
      "More than 4 hours"
    ]
  },
  {
    id: "q3",
    type: "single_choice",
    prompt: "How frequently do you use AI tools?",
    options: [
      "Multiple times per day",
      "Once per day",
      "3-5 days per week",
      "1-2 days per week",
      "Rarely (a few times per month or less)"
    ]
  },
  {
    id: "q4",
    type: "single_choice",
    prompt: "Which AI tool do you use most often?",
    options: [
      "ChatGPT",
      "Claude",
      "Gemini",
      "Microsoft Copilot",
      "Perplexity",
      "GitHub Copilot",
      "Notion AI",
      "Other"
    ]
  },
  {
    id: "q5",
    type: "single_choice",
    prompt: "In writing tasks (e.g., essays, rewriting, proofreading), which AI tool do you use most often?",
    options: [
      "ChatGPT",
      "Claude",
      "Gemini",
      "Microsoft Copilot",
      "Perplexity",
      "Notion AI",
      "Other",
      "I do not use AI for writing"
    ]
  },
  {
    id: "q6",
    type: "single_choice",
    prompt: "In coding tasks (e.g., programming, debugging, explaining code), which AI tool do you use most often?",
    options: [
      "ChatGPT",
      "Claude",
      "Gemini",
      "Microsoft Copilot",
      "GitHub Copilot",
      "Perplexity",
      "Other",
      "I do not use AI for coding"
    ]
  },
  {
    id: "q6a",
    type: "open_text",
    prompt: "Why do you choose this tool for coding tasks?",
    hint: "For example: higher accuracy, better explanations, IDE integration, faster responses, familiarity, etc."
  },
  {
    id: "q7",
    type: "single_choice",
    prompt: "In multiple-choice questions or concept-review tasks, which AI tool do you use most often?",
    options: [
      "ChatGPT",
      "Claude",
      "Gemini",
      "Perplexity",
      "Microsoft Copilot",
      "Other",
      "I do not use AI for this purpose"
    ]
  },
  {
    id: "q8",
    type: "single_choice",
    prompt: "In research or fact-checking tasks, which tool do you use most often?",
    options: [
      "Perplexity",
      "ChatGPT",
      "Claude",
      "Gemini",
      "Google/Bing (non-AI search)",
      "Other",
      "I do not use AI for research"
    ]
  },
  {
    id: "q9",
    type: "single_choice",
    prompt: "What device do you primarily use to access AI tools?",
    options: ["Smartphone", "Laptop", "Desktop computer", "Tablet", "Multiple devices"]
  },
  {
    id: "q10",
    type: "open_text",
    prompt: "Why do you prefer using this device?",
    hint: "For example: convenience, larger screen for coding, integration with development tools, mobility, habit, etc."
  },
  {
    id: "q11",
    type: "single_choice",
    prompt: "To what extent has AI improved your academic productivity?",
    hint: "1 = No improvement, 5 = Significant improvement",
    options: ["1 - No improvement", "2", "3", "4", "5 - Significant improvement"]
  },
  {
    id: "q12",
    type: "dual_open_text",
    prompt: "What do you see as the biggest benefit and the biggest drawback of using AI tools?",
    fields: ["Biggest benefit", "Biggest drawback"]
  }
];

const QUESTION_IDS = QUESTIONS.map((question) => question.id);

function getQuestionById(questionId) {
  return QUESTIONS.find((question) => question.id === questionId) || null;
}

function getQuestionIndex(questionId) {
  return QUESTION_IDS.indexOf(questionId);
}

function getNextQuestionId(questionId) {
  const index = getQuestionIndex(questionId);
  if (index === -1 || index >= QUESTION_IDS.length - 1) {
    return null;
  }

  return QUESTION_IDS[index + 1];
}

function getPreviousQuestionId(questionId) {
  const index = getQuestionIndex(questionId);
  if (index <= 0) {
    return null;
  }

  return QUESTION_IDS[index - 1];
}

function getFirstIncompleteQuestionId(responsesByQuestionId) {
  for (const questionId of QUESTION_IDS) {
    if (!responsesByQuestionId[questionId]) {
      return questionId;
    }
  }

  return null;
}

module.exports = {
  QUESTIONS,
  QUESTION_IDS,
  getFirstIncompleteQuestionId,
  getNextQuestionId,
  getPreviousQuestionId,
  getQuestionById,
  getQuestionIndex
};
