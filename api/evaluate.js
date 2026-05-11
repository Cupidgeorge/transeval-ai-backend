const DEEPSEEK_API_URL = "https://api.deepseek.com/chat/completions";

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function countWords(text = "") {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function validateCriteria(criteria) {
  if (!Array.isArray(criteria) || criteria.length === 0) {
    return {
      valid: false,
      error: "Assessment criteria are missing or invalid."
    };
  }

  const enabledCriteria = criteria.filter((item) => item.enabled !== false);

  if (enabledCriteria.length === 0) {
    return {
      valid: false,
      error: "At least one assessment criterion must be enabled."
    };
  }

  const totalWeight = enabledCriteria.reduce((sum, item) => {
    return sum + Number(item.weight || 0);
  }, 0);

  if (Math.round(totalWeight) !== 100) {
    return {
      valid: false,
      error: `The total weight of enabled criteria must be 100%. Current total: ${totalWeight}%.`
    };
  }

  return {
    valid: true,
    enabledCriteria,
    totalWeight
  };
}

function buildSystemPrompt() {
  return `
You are TransEval AI, an AI-assisted translation assessment system for translation teachers.

You evaluate a student's translation based on teacher-selected assessment criteria and weights.

Your evaluation must be:
- pedagogically useful;
- criterion-based;
- specific and evidence-based;
- suitable for translation teachers and students;
- consistent with the source text, student translation, and optional suggested translation.

Do not invent source-text information.
Do not over-penalize acceptable stylistic differences.
Do not treat the suggested/sample translation as the only correct version; use it as a reference only.
When identifying errors, quote the relevant source segment and student segment.

You must output valid JSON only.
Do not include markdown.
Do not include explanatory text outside the JSON object.
`;
}

function buildUserPrompt({
  sourceText,
  studentTranslation,
  suggestedTranslation,
  enabledCriteria
}) {
  const criteriaText = enabledCriteria
    .map((c) => {
      return `- ${c.label} (${c.weight}%): ${c.description || ""}`;
    })
    .join("\n");

  return `
Please evaluate the student's translation and output the result in JSON format.

SOURCE TEXT:
${sourceText}

STUDENT'S TRANSLATION:
${studentTranslation}

SUGGESTED / SAMPLE TRANSLATION:
${suggestedTranslation || "Not provided. Evaluate directly against the source text."}

ASSESSMENT CRITERIA AND WEIGHTING:
${criteriaText}

ERROR CATEGORIES TO USE WHERE RELEVANT:
- Grammar
- Lexicon
- Terminology
- Accuracy
- Fluency
- Spelling
- Mechanics
- Register
- Cohesion
- Coherence
- Omission
- Addition
- Mistranslation
- Style
- Cultural Adaptation

SCORING RULES:
1. Give each enabled assessment criterion a score.
2. The maximum score for each criterion equals its teacher-defined weight.
3. The total score must equal the sum of all criterion scores.
4. The total score must be out of 100.
5. Major meaning errors should strongly affect Accuracy and Completeness.
6. Grammar, syntax, idiomaticity and naturalness should affect Use of Language.
7. Punctuation, spelling, capitalization and formatting should affect Mechanics.
8. Specialist vocabulary problems should affect Terminology.
9. Logical connection and textual flow should affect Cohesion and Coherence.
10. Audience adaptation, tone, rhetorical adjustment and cultural adaptation should affect Creativity/Adaptation.
11. Error summary counts must match the detailed errors.

Return this exact JSON structure:

{
  "totalScore": 0,
  "criterionScores": [
    {
      "id": "accuracy_completeness",
      "label": "Accuracy and Completeness",
      "score": 0,
      "maxScore": 20,
      "percentage": 0,
      "comment": ""
    }
  ],
  "errorSummary": [
    {
      "category": "Grammar",
      "count": 0
    }
  ],
  "detailedErrors": [
    {
      "category": "Accuracy",
      "criterionId": "accuracy_completeness",
      "severity": "minor",
      "sourceText": "",
      "studentTranslation": "",
      "issue": "",
      "suggestedRevision": ""
    }
  ],
  "overallComment": "",
  "strengths": [],
  "priorityImprovements": [],
  "suggestedImprovedTranslation": ""
}

Important JSON requirements:
- Include all enabled criteria in criterionScores.
- Use the exact criterion labels and weights provided by the teacher.
- criterionScores[].maxScore must equal the criterion weight.
- criterionScores[].score must not exceed criterionScores[].maxScore.
- criterionScores[].percentage must equal score / maxScore * 100.
- totalScore must equal the sum of criterionScores[].score.
- errorSummary counts must match detailedErrors by category.
- If no errors exist in a category, do not include that category in errorSummary.
- detailedErrors should include concrete examples only.
`;
}

export default async function handler(req, res) {
  setCorsHeaders(res);

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Method not allowed. Use POST."
    });
  }

  if (!process.env.DEEPSEEK_API_KEY) {
    return res.status(500).json({
      success: false,
      error: "Server configuration error: missing DeepSeek API key."
    });
  }

  try {
    const {
      sourceText,
      studentTranslation,
      suggestedTranslation,
      criteria
    } = req.body || {};

    if (!sourceText || !sourceText.trim()) {
      return res.status(400).json({
        success: false,
        error: "Source text is required."
      });
    }

    if (!studentTranslation || !studentTranslation.trim()) {
      return res.status(400).json({
        success: false,
        error: "Student's translation is required."
      });
    }

    const criteriaValidation = validateCriteria(criteria);

    if (!criteriaValidation.valid) {
      return res.status(400).json({
        success: false,
        error: criteriaValidation.error
      });
    }

    const sourceWordCount = countWords(sourceText);
    const translationWordCount = countWords(studentTranslation);

    if (sourceWordCount > 2500 || translationWordCount > 2500) {
      return res.status(400).json({
        success: false,
        error: "Input is too long. Please keep the source text and student's translation under 2,500 words each."
      });
    }

    const systemPrompt = buildSystemPrompt();

    const userPrompt = buildUserPrompt({
      sourceText,
      studentTranslation,
      suggestedTranslation,
      enabledCriteria: criteriaValidation.enabledCriteria
    });

    const deepseekResponse = await fetch(DEEPSEEK_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${process.env.DEEPSEEK_API_KEY}`
      },
      body: JSON.stringify({
        model: "deepseek-v4-flash",
        messages: [
          {
            role: "system",
            content: systemPrompt
          },
          {
            role: "user",
            content: userPrompt
          }
        ],
        thinking: {
          type: "disabled"
        },
        response_format: {
          type: "json_object"
        },
        stream: false,
        max_tokens: 5000,
        temperature: 0.2
      })
    });

    const deepseekData = await deepseekResponse.json();

    if (!deepseekResponse.ok) {
      return res.status(deepseekResponse.status).json({
        success: false,
        error: "DeepSeek API request failed.",
        details: deepseekData
      });
    }

    const content = deepseekData.choices?.[0]?.message?.content;

    if (!content) {
      return res.status(500).json({
        success: false,
        error: "DeepSeek returned an empty response.",
        details: deepseekData
      });
    }

    let result;

    try {
      result = JSON.parse(content);
    } catch (error) {
      return res.status(500).json({
        success: false,
        error: "DeepSeek returned content that was not valid JSON.",
        raw: content
      });
    }

    return res.status(200).json({
      success: true,
      result,
      usage: deepseekData.usage || null
    });
  } catch (error) {
    console.error("Evaluation error:", error);

    return res.status(500).json({
      success: false,
      error: "Failed to evaluate translation.",
      details: error.message || String(error)
    });
  }
}