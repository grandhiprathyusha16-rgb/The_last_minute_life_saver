import express from "express";
import path from "path";
import fs from "fs";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";
import { createServer as createViteServer } from "vite";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// In-memory simple storage to persist tasks and blocked calendar slots across refreshes
let appState = {
  critical_focus_card: {
    task_title: "Project Alpha Submission",
    deadline_remaining: "02:45:07", // Default countdown start
    urgency_level: "Red Alert",
    ai_proactive_motivation: "Stop scrolling. Every second wasted is a resource depleted. Finish the executive summary now."
  },
  intelligent_priority_list: [
    {
      task_id: "1",
      task_name: "Review Financial Audit",
      due_date: "14:00 today (12m left)",
      priority_badge: "Critical",
      completion_percentage: 10
    },
    {
      task_id: "2",
      task_name: "Internal Sync: Ops Team",
      due_date: "1h 20m from now",
      priority_badge: "High",
      completion_percentage: 30
    },
    {
      task_id: "3",
      task_name: "Refactor Legacy Auth",
      due_date: "Tomorrow",
      priority_badge: "Medium",
      completion_percentage: 0
    },
    {
      task_id: "4",
      task_name: "Update LinkedIn Profile",
      due_date: "Next week",
      priority_badge: "Low",
      completion_percentage: 60
    }
  ],
  autonomous_schedule_blocks: [
    {
      suggested_time_slot: "Today 4:00 PM - 6:00 PM",
      purpose: "Deep Work: Financial Audit Prep",
      reasoning: "Compliance deadline at 14:00 requires immediate resolution of missing document #402."
    },
    {
      suggested_time_slot: "Tomorrow 9:00 AM - 11:30 AM",
      purpose: "Security Focus: Refactor Legacy Auth",
      reasoning: "Engineering backlog item 812 is aging. Recommended slot during peak morning focus."
    }
  ],
  personalized_context_hints: [
    "Your device is set to Vigilant Overlord Mode. Distracting tabs (YouTube, Twitter) will trigger loud chime reminders if left active for >3 minutes.",
    "Critical tasks are clustered before 4 PM. We suggest blocking all incoming Slack pings."
  ],
  focus_sessions_count: 12,
  efficiency_rate: 94,
  vigilance_level: "Overlord", // "Reminder" | "Coach" | "Overlord"
  ai_tone: "Stern Commander", // "Stern Commander" | "Panicked Buddy" | "Strict Coach"
  chat_history: [
    { role: "assistant", text: "Vigilance Mode is active. I have analyzed your 4 current directives. 'Project Alpha Submission' is your highest danger zone. What's blocking you?" }
  ]
};

// Safe helper to initialize GoogleGenAI without throwing on boot
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY" || apiKey.trim() === "") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      }
    }
  });
}

// 1. Endpoint to retrieve current app state
app.get("/api/state", (req, res) => {
  res.json(appState);
});

// 2. Endpoint to reset or update local settings/state
app.post("/api/state/update", (req, res) => {
  const { vigilance_level, ai_tone, focus_sessions_count, efficiency_rate } = req.body;
  if (vigilance_level !== undefined) appState.vigilance_level = vigilance_level;
  if (ai_tone !== undefined) appState.ai_tone = ai_tone;
  if (focus_sessions_count !== undefined) appState.focus_sessions_count = focus_sessions_count;
  if (efficiency_rate !== undefined) appState.efficiency_rate = efficiency_rate;
  res.json({ success: true, state: appState });
});

// 3. Endpoint to block a schedule block on the calendar
app.post("/api/calendar/block", (req, res) => {
  const { suggested_time_slot, purpose, reasoning } = req.body;
  // In a real app we would call Google Calendar, here we persist it locally
  appState.autonomous_schedule_blocks = appState.autonomous_schedule_blocks.filter(
    b => b.suggested_time_slot !== suggested_time_slot
  );
  // We can add a success context hint
  appState.personalized_context_hints.unshift(
    `SUCCESS: Blocked "${purpose}" for ${suggested_time_slot} in your Calendar.`
  );
  res.json({ success: true, message: `Calendar slot blocked: ${purpose}`, state: appState });
});

// 4. Endpoint to add an ad-hoc urgent task
app.post("/api/tasks/add", (req, res) => {
  const { name, due_date, priority_badge } = req.body;
  const newTask = {
    task_id: String(Date.now()),
    task_name: name || "Untitled Task",
    due_date: due_date || "Today",
    priority_badge: priority_badge || "Medium",
    completion_percentage: 0
  };
  appState.intelligent_priority_list.unshift(newTask);
  res.json({ success: true, task: newTask, state: appState });
});

// 5. Endpoint to complete or delete a task
app.post("/api/tasks/toggle", (req, res) => {
  const { task_id } = req.body;
  const taskIndex = appState.intelligent_priority_list.findIndex(t => t.task_id === task_id);
  if (taskIndex !== -1) {
    const task = appState.intelligent_priority_list[taskIndex];
    if (task.completion_percentage === 100) {
      task.completion_percentage = 0;
    } else {
      task.completion_percentage = 100;
      appState.focus_sessions_count += 1; // Complete a task, gain a focus count!
    }
    res.json({ success: true, state: appState });
  } else {
    res.status(404).json({ error: "Task not found" });
  }
});

// 6. Endpoint to analyze unstructured input and intelligently prioritize
app.post("/api/analyze-deadline", async (req, res) => {
  const { input } = req.body;
  if (!input || input.trim() === "") {
    return res.status(400).json({ error: "Input is required" });
  }

  const ai = getGeminiClient();
  if (!ai) {
    // Graceful offline fallback with helpful custom messages based on input
    const mockAnalysis = generateFallbackState(input);
    appState.critical_focus_card = mockAnalysis.critical_focus_card;
    appState.intelligent_priority_list = mockAnalysis.intelligent_priority_list;
    appState.autonomous_schedule_blocks = mockAnalysis.autonomous_schedule_blocks;
    appState.personalized_context_hints = [
      "Running on heuristic parser (Gemini API key not configured in Secrets panel).",
      ...mockAnalysis.personalized_context_hints
    ];
    return res.json({
      success: true,
      apiKeyMissing: true,
      state: appState
    });
  }

  try {
    const systemInstruction = `You are the core AI intelligence for "The Last-Minute Life Saver," a proactive productivity companion.
Your tone is ${appState.ai_tone} (${appState.ai_tone === "Stern Commander" ? "Vigilant, direct, strict, using sharp warnings to motivate action" : appState.ai_tone === "Panicked Buddy" ? "Highly energetic, supportive, mildly anxious about the ticking clock, urging instant action" : "Professional, feedback-driven coach demanding discipline"}).
Analyze the user's unstructured input (e.g. panicked lists, deadlines, task rants).
Return a strictly structured JSON object mapping perfectly to the requested components.
Assign logical priorities: 'Critical', 'High', 'Medium', 'Low'.
Generate an 'Urgent Action' focused item containing the single most high-risk deadline task that requires immediate action, with a proactive motivational advice snippet.
Also, design autonomous time blocks for preparation or completion of these tasks.

Your response MUST match this schema:
{
  "critical_focus_card": {
    "task_title": "String",
    "deadline_remaining": "String (e.g., '2 hours left', 'Tomorrow at 3 PM')",
    "urgency_level": "String ('Red Alert' | 'High Warning')",
    "ai_proactive_motivation": "A direct, sharp, custom warning or quote fitting your AI tone to force them to act now"
  },
  "intelligent_priority_list": [
    {
      "task_id": "String",
      "task_name": "String",
      "due_date": "String (time frame or absolute time)",
      "priority_badge": "String ('Critical' | 'High' | 'Medium' | 'Low')",
      "completion_percentage": 0
    }
  ],
  "autonomous_schedule_blocks": [
    {
      "suggested_time_slot": "String (e.g., 'Today 4:00 PM - 6:00 PM')",
      "purpose": "String",
      "reasoning": "String why this slot was selected"
    }
  ],
  "personalized_context_hints": [
    "String (smart advice, context-aware widget-sized tip)"
  ]
}`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: `Current local time is: ${new Date().toISOString()}. Analyze this urgent user input: "${input}"`,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          required: ["critical_focus_card", "intelligent_priority_list", "autonomous_schedule_blocks", "personalized_context_hints"],
          properties: {
            critical_focus_card: {
              type: Type.OBJECT,
              required: ["task_title", "deadline_remaining", "urgency_level", "ai_proactive_motivation"],
              properties: {
                task_title: { type: Type.STRING },
                deadline_remaining: { type: Type.STRING },
                urgency_level: { type: Type.STRING },
                ai_proactive_motivation: { type: Type.STRING }
              }
            },
            intelligent_priority_list: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                required: ["task_id", "task_name", "due_date", "priority_badge", "completion_percentage"],
                properties: {
                  task_id: { type: Type.STRING },
                  task_name: { type: Type.STRING },
                  due_date: { type: Type.STRING },
                  priority_badge: { type: Type.STRING },
                  completion_percentage: { type: Type.NUMBER }
                }
              }
            },
            autonomous_schedule_blocks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                required: ["suggested_time_slot", "purpose", "reasoning"],
                properties: {
                  suggested_time_slot: { type: Type.STRING },
                  purpose: { type: Type.STRING },
                  reasoning: { type: Type.STRING }
                }
              }
            },
            personalized_context_hints: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          }
        }
      }
    });

    const parsed = JSON.parse(response.text.trim());
    
    // Update global app state with the intelligence
    appState.critical_focus_card = parsed.critical_focus_card;
    appState.intelligent_priority_list = parsed.intelligent_priority_list;
    appState.autonomous_schedule_blocks = parsed.autonomous_schedule_blocks;
    appState.personalized_context_hints = parsed.personalized_context_hints;
    appState.focus_sessions_count += 1; // Triggering AI assist logs an active focus session trigger

    res.json({ success: true, state: appState });
  } catch (error: any) {
    console.error("Gemini API Error:", error);
    res.status(500).json({ error: "Failed to process request with AI: " + error.message });
  }
});

// 7. Chat assist endpoint (allows user to discuss task blocks or ask for advice)
app.post("/api/chat", async (req, res) => {
  const { message } = req.body;
  if (!message || message.trim() === "") {
    return res.status(400).json({ error: "Message is required" });
  }

  // Push user message
  appState.chat_history.push({ role: "user", text: message });

  const ai = getGeminiClient();
  if (!ai) {
    // Fallback response if API key is missing
    let fallbackReply = `[Key Missing] I understand your panic about "${message}". As your ${appState.ai_tone}, I advise you to drop all low-urgency items, close all browser tabs, and spend the next 25 minutes completely focused on your Critical Focus directive!`;
    appState.chat_history.push({ role: "assistant", text: fallbackReply });
    return res.json({ success: true, reply: fallbackReply, apiKeyMissing: true, state: appState });
  }

  try {
    const formattedHistory = appState.chat_history.map(h => `${h.role === "user" ? "User" : "AI (" + appState.ai_tone + ")"}: ${h.text}`).join("\n");
    const systemInstruction = `You are the witty, proactive, and direct productivity assistant for "The Last-Minute Life Saver" app.
Your tone is ${appState.ai_tone}. Speak in 1-3 short, highly urgent, and punchy sentences.
If the user asks you to reschedule, plan, or complete a task, suggest specific action items.
Do not be passive! Tell them exactly what they must start right now.`;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: `Here is our conversation history:\n${formattedHistory}\n\nUser's latest message: "${message}"\nResponse:`,
      config: {
        systemInstruction,
        temperature: 1.0,
      }
    });

    const replyText = response.text.trim();
    appState.chat_history.push({ role: "assistant", text: replyText });

    res.json({ success: true, reply: replyText, state: appState });
  } catch (error: any) {
    console.error("Gemini Chat Error:", error);
    res.status(500).json({ error: "Failed to query chat: " + error.message });
  }
});

// Clear Chat History endpoint
app.post("/api/chat/clear", (req, res) => {
  appState.chat_history = [
    { role: "assistant", text: `Emergency feed reset. I am in ${appState.ai_tone} mode. What is currently causing you the most dread? Let's defuse it.` }
  ];
  res.json({ success: true, state: appState });
});

// Reset State endpoint
app.post("/api/state/reset", (req, res) => {
  appState = {
    critical_focus_card: {
      task_title: "Project Alpha Submission",
      deadline_remaining: "02:45:07", // Default countdown start
      urgency_level: "Red Alert",
      ai_proactive_motivation: "Stop scrolling. Every second wasted is a resource depleted. Finish the executive summary now."
    },
    intelligent_priority_list: [
      {
        task_id: "1",
        task_name: "Review Financial Audit",
        due_date: "14:00 today (12m left)",
        priority_badge: "Critical",
        completion_percentage: 10
      },
      {
        task_id: "2",
        task_name: "Internal Sync: Ops Team",
        due_date: "1h 20m from now",
        priority_badge: "High",
        completion_percentage: 30
      },
      {
        task_id: "3",
        task_name: "Refactor Legacy Auth",
        due_date: "Tomorrow",
        priority_badge: "Medium",
        completion_percentage: 0
      },
      {
        task_id: "4",
        task_name: "Update LinkedIn Profile",
        due_date: "Next week",
        priority_badge: "Low",
        completion_percentage: 60
      }
    ],
    autonomous_schedule_blocks: [
      {
        suggested_time_slot: "Today 4:00 PM - 6:00 PM",
        purpose: "Deep Work: Financial Audit Prep",
        reasoning: "Compliance deadline at 14:00 requires immediate resolution of missing document #402."
      },
      {
        suggested_time_slot: "Tomorrow 9:00 AM - 11:30 AM",
        purpose: "Security Focus: Refactor Legacy Auth",
        reasoning: "Engineering backlog item 812 is aging. Recommended slot during peak morning focus."
      }
    ],
    personalized_context_hints: [
      "Your device is set to Vigilant Overlord Mode. Distracting tabs (YouTube, Twitter) will trigger loud chime reminders if left active for >3 minutes.",
      "Critical tasks are clustered before 4 PM. We suggest blocking all incoming Slack pings."
    ],
    focus_sessions_count: 12,
    efficiency_rate: 94,
    vigilance_level: "Overlord", // "Reminder" | "Coach" | "Overlord"
    ai_tone: "Stern Commander", // "Stern Commander" | "Panicked Buddy" | "Strict Coach"
    chat_history: [
      { role: "assistant", text: "Vigilance Mode is active. I have analyzed your 4 current directives. 'Project Alpha Submission' is your highest danger zone. What's blocking you?" }
    ]
  };
  res.json({ success: true, state: appState });
});

// Helper to generate smart fallback state based on simple heuristics in user's prompt
function generateFallbackState(userInput: string) {
  const lower = userInput.toLowerCase();
  
  let task_title = "Direct Deadline Directive";
  let deadline_remaining = "01:30:00";
  let urgency_level = "High Warning";
  let motivation = "Heuristics detect high task complexity. Take immediate micro-steps to prevent failure.";
  
  if (lower.includes("exam") || lower.includes("study") || lower.includes("test")) {
    task_title = "Emergency Study & Review";
    deadline_remaining = "04:00:00";
    urgency_level = "High Warning";
    motivation = "Close the textbook and run active recall. Staring at notes won't save your grades now.";
  } else if (lower.includes("code") || lower.includes("bug") || lower.includes("deploy") || lower.includes("build")) {
    task_title = "Production Hotfix / Code Submit";
    deadline_remaining = "00:45:00";
    urgency_level = "Red Alert";
    motivation = "Draft a minimalist version, test the happy path, and push it. Perfect is the enemy of submitted.";
  } else if (lower.includes("meeting") || lower.includes("presentation") || lower.includes("slides")) {
    task_title = "Slide deck & Pitch Prep";
    deadline_remaining = "02:15:00";
    urgency_level = "Red Alert";
    motivation = "Outline the three key core metrics. Visuals are secondary to confidence.";
  } else if (userInput.length > 5) {
    // Truncate first few words as title
    const words = userInput.split(" ").slice(0, 4).join(" ");
    task_title = words.charAt(0).toUpperCase() + words.slice(1);
  }

  return {
    critical_focus_card: {
      task_title,
      deadline_remaining,
      urgency_level,
      ai_proactive_motivation: motivation
    },
    intelligent_priority_list: [
      {
        task_id: "fall-1",
        task_name: task_title,
        due_date: "Immediate Action Required",
        priority_badge: "Critical",
        completion_percentage: 10
      },
      {
        task_id: "fall-2",
        task_name: "Isolate distractions & close tabs",
        due_date: "First 5 minutes",
        priority_badge: "High",
        completion_percentage: 0
      },
      {
        task_id: "fall-3",
        task_name: "Follow-up schedule optimization",
        due_date: "Today",
        priority_badge: "Medium",
        completion_percentage: 40
      }
    ],
    autonomous_schedule_blocks: [
      {
        suggested_time_slot: "Next 90 minutes",
        purpose: `Hyper-Focus: Prep for ${task_title}`,
        reasoning: "Heuristics selected this block to maximize pre-deadline neurological efficiency."
      }
    ],
    personalized_context_hints: [
      "Vigilant mode mapped your custom inputs using offline local NLP algorithms.",
      "Get up, stretch for 30 seconds, and commit immediately to single-task focus."
    ]
  };
}

// Vite / static file serving integration
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
