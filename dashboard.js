const { EventEmitter } = require("node:events");
const path = require("node:path");

const moodChoices = new Set(["Low", "Uneasy", "Okay", "Good", "Great"]);
const milestoneCount = 10;
const fallbackQuote = {
    quote: "A small step still changes where you’re standing.",
    author: "MindSpace",
    source: "local",
};

function today() {
    return new Date().toLocaleDateString("sv-SE");
}

function createDashboard({ dataDir, loadJsonArray, writeJsonArray, readForm, sendJson }) {
    const tasksFile = path.join(dataDir, "tasks.json");
    const moodsFile = path.join(dataDir, "moods.json");
    const learningFile = path.join(dataDir, "learning.json");
    const activityFile = path.join(dataDir, "activity.json");
    const quotesFile = path.join(dataDir, "quote.json");

    let tasks = loadJsonArray(tasksFile);
    let nextTaskId = tasks.reduce((next, task) => Math.max(next, task.id + 1), Date.now());
    let moods = loadJsonArray(moodsFile);
    let completedMilestones = loadJsonArray(learningFile);
    let activity = loadJsonArray(activityFile);
    let [savedQuote] = loadJsonArray(quotesFile);
    let quoteRequest;
    let quoteRetryAt = 0;

    const events = new EventEmitter();
    events.on("activity", (message) => {
        const updatedActivity = [{ message, at: new Date().toISOString() }, ...activity];
        try {
            writeJsonArray(activityFile, updatedActivity);
        } catch (error) {
            // The journal entry or task is already saved. Keep its activity visible this session.
            console.error("Could not write activity log", error);
        }
        activity = updatedActivity;
    });

    function save(res, file, entries) {
        try {
            writeJsonArray(file, entries);
            return true;
        } catch (error) {
            console.error("Could not write " + path.basename(file), error);
            sendJson(res, 500, { error: "Could not save changes" });
            return false;
        }
    }

    function withForm(req, res, callback) {
        readForm(req, (form) => {
            if (form === null) {
                sendJson(res, 413, { error: "Request body is too large" });
                return;
            }
            callback(form);
        });
    }

    async function fetchDailyQuote(date) {
        let quote;
        try {
            const response = await fetch("https://dummyjson.com/quotes/random", {
                signal: AbortSignal.timeout(3500),
            });
            if (!response.ok) throw new Error("Quote provider returned " + response.status);
            const result = await response.json();
            if (typeof result.quote !== "string" || !result.quote.trim() ||
                typeof result.author !== "string" || !result.author.trim()) {
                throw new Error("Quote provider returned an invalid quote");
            }
            quote = { date, quote: result.quote.trim(), author: result.author.trim(), source: "dummyjson" };
        } catch {
            quoteRetryAt = Date.now() + 60_000;
            return { date, ...fallbackQuote };
        }

        savedQuote = quote;
        try {
            writeJsonArray(quotesFile, [quote]);
        } catch (error) {
            console.error("Could not cache the daily quote", error);
        }
        return quote;
    }

    function dailyQuote() {
        const date = today();
        if (savedQuote?.date === date) return Promise.resolve(savedQuote);
        if (Date.now() < quoteRetryAt) return Promise.resolve({ date, ...fallbackQuote });
        if (!quoteRequest) {
            quoteRequest = fetchDailyQuote(date).finally(() => { quoteRequest = undefined; });
        }
        return quoteRequest;
    }

    function route(req, res, url) {
        const { method } = req;
        const { pathname } = url;

        if (method === "GET" && pathname === "/api/tasks") {
            sendJson(res, 200, tasks);
            return true;
        }

        if (method === "POST" && pathname === "/api/tasks") {
            withForm(req, res, (form) => {
                const name = (form.get("name") ?? "").trim();
                if (!name || name.length > 120) {
                    sendJson(res, 400, { error: "Enter a task name of up to 120 characters" });
                    return;
                }
                const task = { id: nextTaskId, name, completed: false };
                const updatedTasks = [...tasks, task];
                if (!save(res, tasksFile, updatedTasks)) return;
                tasks = updatedTasks;
                nextTaskId++;
                events.emit("activity", "Added task: " + name);
                sendJson(res, 201, task);
            });
            return true;
        }

        const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
        if (method === "PATCH" && taskMatch) {
            withForm(req, res, (form) => {
                const completed = form.get("completed");
                if (completed !== "true" && completed !== "false") {
                    sendJson(res, 400, { error: "Completed must be true or false" });
                    return;
                }
                const index = tasks.findIndex((task) => task.id === Number(taskMatch[1]));
                if (index === -1) {
                    sendJson(res, 404, { error: "Task not found" });
                    return;
                }
                const task = { ...tasks[index], completed: completed === "true" };
                const updatedTasks = tasks.slice();
                updatedTasks[index] = task;
                if (!save(res, tasksFile, updatedTasks)) return;
                tasks = updatedTasks;
                sendJson(res, 200, task);
            });
            return true;
        }

        if (method === "GET" && pathname === "/api/mood") {
            const date = today();
            sendJson(res, 200, moods.find((entry) => entry.date === date) ?? { date, mood: null });
            return true;
        }

        if (method === "PUT" && pathname === "/api/mood") {
            withForm(req, res, (form) => {
                const mood = form.get("mood");
                if (!moodChoices.has(mood)) {
                    sendJson(res, 400, { error: "Choose a mood from the list" });
                    return;
                }
                const date = today();
                const entry = { date, mood };
                const updatedMoods = [...moods.filter((saved) => saved.date !== date), entry];
                if (!save(res, moodsFile, updatedMoods)) return;
                moods = updatedMoods;
                sendJson(res, 200, entry);
            });
            return true;
        }

        if (method === "GET" && pathname === "/api/learning") {
            sendJson(res, 200, { completed: completedMilestones });
            return true;
        }

        const milestoneMatch = pathname.match(/^\/api\/learning\/(\d+)$/);
        if (method === "PATCH" && milestoneMatch) {
            const id = Number(milestoneMatch[1]);
            if (id < 1 || id > milestoneCount) {
                sendJson(res, 404, { error: "Milestone not found" });
                return true;
            }
            withForm(req, res, (form) => {
                const completed = form.get("completed");
                if (completed !== "true" && completed !== "false") {
                    sendJson(res, 400, { error: "Completed must be true or false" });
                    return;
                }
                const updatedMilestones = completedMilestones.filter((item) => item !== id);
                if (completed === "true") updatedMilestones.push(id);
                if (!save(res, learningFile, updatedMilestones)) return;
                completedMilestones = updatedMilestones;
                sendJson(res, 200, { id, completed: completed === "true" });
            });
            return true;
        }

        if (method === "GET" && pathname === "/api/activity") {
            sendJson(res, 200, activity.slice(0, 5));
            return true;
        }

        if (method === "GET" && pathname === "/api/quote") {
            dailyQuote().then((quote) => sendJson(res, 200, quote));
            return true;
        }

        return false;
    }

    return { route, recordActivity: (message) => events.emit("activity", message) };
}

module.exports = { createDashboard };
