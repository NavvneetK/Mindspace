const http=require("http");
const fs=require("fs");
const path=require("path");
const { createDashboard } = require("./dashboard");


const pages={
    "/":"Welcome to MindSpace",
    "/journal":"Your personal Journal",
    "/goals":"Your goals",
    "/tasks": "Your daily tasks",
    "/about":"About Mindspace",
};
const files={
    "/":["index.html","text/html;charset=utf-8"],
    "/css/styles.css": ["css/styles.css", "text/css; charset=utf-8"],
    "/js/app.js": ["js/app.js", "text/javascript; charset=utf-8"],
    "/assets/woodland-creek.jpg": ["assets/woodland-creek.jpg", "image/jpeg"],
};

const dataDir = path.join(__dirname, "data");
const journalFile = path.join(dataDir, "journal.json");

fs.mkdirSync(dataDir, { recursive: true });

function loadJsonArray(file) {
    try {
        const contents = fs.readFileSync(file, "utf8");
        const entries = JSON.parse(contents);

        if (!Array.isArray(entries)) {
            throw new Error(path.basename(file) + " must contain an array");
        }

        return entries;
    } catch (error) {
        if (error.code === "ENOENT") return [];
        throw error;
    }
}

function writeJsonArray(file, entries) {
    const tempFile = file + ".tmp";
    fs.writeFileSync(tempFile, JSON.stringify(entries, null, 2), "utf8");
    fs.renameSync(tempFile, file);
}

function readForm(req, callback) {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
        if (body === null) return;
        if (body.length + chunk.length > 64_000) {
            body = null;
            return;
        }
        body += chunk;
    });
    req.on("end", () => callback(body === null ? null : new URLSearchParams(body)));
}

function sendJson(res, status, value) {
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.end(JSON.stringify(value));
}

const dashboard = createDashboard({ dataDir, loadJsonArray, writeJsonArray, readForm, sendJson });

let journalEntries = loadJsonArray(journalFile).map((entry, index) => ({
    ...entry,
    id: entry.id ?? index + 1,
}));

let nextJournalId = journalEntries.reduce(
    (next, entry) => Math.max(next, entry.id + 1),
    Date.now()
);

function saveJournalEntries(updatedEntries) {
    writeJsonArray(journalFile, updatedEntries);
    journalEntries = updatedEntries;
}

const goalsFile = path.join(dataDir, "goals.json");
let goals = loadJsonArray(goalsFile);
let nextGoalId = goals.reduce((next, goal) => Math.max(next, goal.id + 1), Date.now());

function saveGoals(res, updatedGoals) {
    try {
        writeJsonArray(goalsFile, updatedGoals);
        goals = updatedGoals;
        return true;
    } catch (error) {
        console.error(error);
        sendJson(res, 500, { error: "Could not save goals" });
        return false;
    }
}

const server=http.createServer((req,res)=>{
    console.log(req.url);
    console.log(req.method);

    let url;
    try {
        url = new URL(req.url, "http://localhost:3000");
    } catch {
        sendJson(res, 400, { error: "Invalid request URL" });
        return;
    }

    if (dashboard.route(req, res, url)) return;

    const goalListPath = url.pathname === "/api/goals";
    const goalMatch = url.pathname.match(/^\/api\/goals\/(\d+)$/);

    if (req.method === "GET" && goalListPath) {
        sendJson(res, 200, goals);
        return;
    }

    if (req.method === "DELETE" && goalMatch) {
        const remaining = goals.filter((goal) => goal.id !== Number(goalMatch[1]));
        if (remaining.length === goals.length) {
            sendJson(res, 404, { error: "Goal not found" });
            return;
        }
        if (saveGoals(res, remaining)) {
            res.statusCode = 204;
            res.end();
        }
        return;
    }

    const creatingGoal = req.method === "POST" && goalListPath;
    const editingGoal = req.method === "PUT" && goalMatch !== null;
    if (creatingGoal || editingGoal) {
        readForm(req, (form) => {
            if (form === null) {
                sendJson(res, 413, { error: "Request body is too large" });
                return;
            }
            const name = (form.get("name") ?? "").trim();
            if (!name || name.length > 120) {
                sendJson(res, 400, { error: "Enter a goal name of up to 120 characters" });
                return;
            }

            const index = creatingGoal
                ? goals.length
                : goals.findIndex((goal) => goal.id === Number(goalMatch[1]));
            if (index === -1) {
                sendJson(res, 404, { error: "Goal not found" });
                return;
            }

            const goal = { id: creatingGoal ? nextGoalId : goals[index].id, name };
            const updatedGoals = goals.slice();
            updatedGoals[index] = goal;

            if (saveGoals(res, updatedGoals)) {
                if (creatingGoal) nextGoalId++;
                sendJson(res, creatingGoal ? 201 : 200, goal);
            }
        });
        return;
    }

    if (req.method === "GET" && url.pathname === "/api/journal") {
        const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();

        const matches = journalEntries.filter((entry) => {
            const searchableText = `${entry.title} ${entry.text}`.toLowerCase();
            return searchableText.includes(query);
        });

        sendJson(res, 200, matches.reverse());
        return;
    }

    const isCreating = req.method === "POST" && url.pathname === "/api/journal";
    const journalItemMatch = url.pathname.match(/^\/api\/journal\/(\d+)$/);
    const isEditing = req.method === "PUT" && journalItemMatch !== null;


    if (req.method === "DELETE" && journalItemMatch !== null) {
        const id = Number(journalItemMatch[1]);
        const remaining = journalEntries.filter((entry) => entry.id !== id);

        if (remaining.length === journalEntries.length) {
            res.statusCode = 404;
            res.end("Journal entry not found");
            return;
        }

        try {
            saveJournalEntries(remaining);
        } catch (error) {
            console.error(error);
            res.statusCode = 500;
            res.end("Could not delete the journal entry");
            return;
        }

        res.statusCode = 204;
        res.end();
        return;
    }

    if (isCreating || isEditing) {
        readForm(req, (form) => {
            if (form === null) {
                sendJson(res, 413, { error: "Request body is too large" });
                return;
            }

            const title = (form.get("title") ?? "").trim();
            const text = (form.get("text") ?? "").trim();

            if (!title || !text || title.length > 100 || text.length > 5000) {
                sendJson(res, 400, { error: "Enter a title and valid entry text" });
                return;
            }

            const entryIndex = isEditing
                ? journalEntries.findIndex((entry) => entry.id === Number(journalItemMatch[1]))
                : journalEntries.length;
            if (entryIndex === -1) {
                sendJson(res, 404, { error: "Journal entry not found" });
                return;
            }

            const id = isEditing ? journalEntries[entryIndex].id : nextJournalId;
            const entry = { id, title, text };
            const updatedEntries = journalEntries.slice();
            updatedEntries[entryIndex] = entry;

            try {
                saveJournalEntries(updatedEntries);
            } catch (error) {
                console.error(error);
                sendJson(res, 500, { error: "Could not save the journal entry" });
                return;
            }

            if (isCreating) nextJournalId++;
            dashboard.recordActivity((isEditing ? "Edited journal entry: " : "Added journal entry: ") + entry.title);

            sendJson(res, isEditing ? 200 : 201, entry);
        });
        return;
    }

    if (req.method === "GET" && Object.hasOwn(files, url.pathname)) {
        const [filename, contentType] = files[url.pathname];
        const filePath = path.join(__dirname, "public", filename);

        fs.readFile(filePath, (error, data) => {
            if (error) {
                console.error(error);
                res.statusCode = 500;
                res.setHeader("Content-Type", "text/plain; charset=utf-8");
                res.end("Could not load the requested file");
                return;
            }

            res.statusCode = 200;
            res.setHeader("Content-Type", contentType);
            res.end(data);
        });
        return;
    }

    if (url.pathname.startsWith("/api/")) {
        sendJson(res, 404, { error: "API route not found" });
        return;
    }

    const pageExists=Object.hasOwn(pages,req.url);
    res.statusCode=pageExists?200:404;
    res.end(pageExists?pages[req.url]:"Page not Found");
});

server.listen(3000,()=>{
    console.log("Server is running on port 3000");
});
