// backend/routes/process.js
const express = require("express");
const multer = require("multer");
const xlsx = require("xlsx");
const path = require("path");
const fs = require("fs");
const PDFDocument = require("pdfkit");

const { fetchLeetCodeData } = require("../services/leetcodeService");

const router = express.Router();

// Multer disk storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, "uploads/"),
  filename: (req, file, cb) => cb(null, Date.now() + "-" + file.originalname)
});
const upload = multer({ storage, limits: { fileSize: 15 * 1024 * 1024 } }); // 15MB

// Concurrency runner
async function runWithConcurrency(tasks, limit = 5) {
  let i = 0;
  const results = new Array(tasks.length);
  async function worker() {
    while (true) {
      const idx = i++;
      if (idx >= tasks.length) break;
      try { results[idx] = await tasks[idx](); } catch { results[idx] = null; }
    }
  }
  const workers = [];
  for (let w = 0; w < Math.min(limit, tasks.length); w++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

// Detect columns
function detectColumns(sampleRow = {}) {
  const keys = Object.keys(sampleRow);
  let nameKey = null, handleKey = null;
  const nameCandidates = ["name", "student", "full name", "student name"];
  const handleCandidates = ["handle","leetcode","leetcode handle","lc","username","user","handle name","leetcodehandle"];
  for (const k of keys) {
    const kl = k.toLowerCase();
    if (!nameKey && nameCandidates.some(c => kl.includes(c))) nameKey = k;
    if (!handleKey && handleCandidates.some(c => kl.includes(c))) handleKey = k;
  }
  if (!nameKey && keys.length >= 1) nameKey = keys[0];
  if (!handleKey && keys.length >= 2) handleKey = keys[1];
  return { nameKey, handleKey };
}

router.post("/", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ message: "No file uploaded" });

    // Read Excel
    const filePath = path.resolve(req.file.path);
    const workbook = xlsx.readFile(filePath);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const rows = xlsx.utils.sheet_to_json(sheet, { defval: "" });

    // cleanup
    try { fs.unlinkSync(filePath); } catch {}

    if (!rows || rows.length === 0) {
      return res.status(400).json({ message: "Excel sheet is empty or not readable" });
    }

    const { nameKey, handleKey } = detectColumns(rows[0]);
    const students = rows.map(r => ({
      name: (r[nameKey] || r.Name || "").toString().trim(),
      handle: (
        r[handleKey] || r["handle"] || r["leetcode"] || r["LeetCode"] ||
        r["leetcodeHandle"] || r["LeetCodeHandle"] || r["username"] || r["Username"] || ""
      ).toString().trim()
    })).filter(s => s.handle);

    if (students.length === 0) {
      return res.status(400).json({ message: "No leetcode handles found in the sheet" });
    }

    const MAX = 300;
    if (students.length > MAX) {
      return res.status(400).json({ message: `Too many rows (max ${MAX}). Reduce and try again.` });
    }

    // Fetch data
    const tasks = students.map(s => async () => {
      const data = await fetchLeetCodeData(s.handle);
      const ratingRaw = data.rating ?? data.contestRating ?? 0;               // already ceil'd
      const problemsSolvedRaw = data.problemsSolved ?? data.totalSolved ?? 0;
      const solvedLast30Days = data.activity?.solvedLast30Days ?? data.solvedLast30Days ?? 0;
      const longestStreakDays = data.activity?.longestStreakDays ?? data.longestStreakDays ?? 0;
      const globalRank = data.globalRank ?? 0;
      return {
        name: s.name || data.name || s.handle,
        handle: s.handle,
        rating: Number(ratingRaw) || 0,
        problemsSolved: Number(problemsSolvedRaw) || 0,
        solvedLast30Days: Number(solvedLast30Days) || 0,
        longestStreakDays: Number(longestStreakDays) || 0,
        globalRank: Number(globalRank) || 0
      };
    });

    const results = await runWithConcurrency(tasks, 5);
    const validResults = results.map(r => r || ({
      name: "", handle: "", rating: 0, problemsSolved: 0, solvedLast30Days: 0, longestStreakDays: 0, globalRank: 0
    }));

    // Rated-first ranking logic
    const rated = validResults.filter(r => r.rating > 0);
    const unrated = validResults.filter(r => r.rating === 0);

    rated.sort((a, b) => {
      if (b.rating !== a.rating) return b.rating - a.rating;
      return b.problemsSolved - a.problemsSolved;
    });
    unrated.sort((a, b) => b.problemsSolved - a.problemsSolved);

    const finalResults = [...rated, ...unrated];
    finalResults.forEach((r, idx) => (r.rank = idx + 1));

    // PDF (LANDSCAPE to fit extra columns)
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=leetcode_rankings.pdf");

    const doc = new PDFDocument({ margin: 50, size: "A4", layout: "landscape" });
    doc.pipe(res);

    // Title + subtitle
    doc.fontSize(18).font("Helvetica-Bold").text("LeetCode Rankings", { align: "center" });
    doc.moveDown(0.2);
    doc.fontSize(10).font("Helvetica").text(
      `Ranked by rating (ceil), ties by total solved; unrated placed after rated • Users: ${finalResults.length} • Generated: ${new Date().toLocaleString()}`,
      { align: "center" }
    );
    doc.moveDown(0.8);

    // Table layout
    const startX = 40;
    const totalWidth = 740; // approx A4 landscape inner width
    const colWidths = {
      rank: 40,
      name: 180,
      handle: 140,
      rating: 60,
      solved: 70,
      last30: 70,
      longest: 70,
      gRank: 70
    };
    const colX = {
      rank: startX,
      name: startX + colWidths.rank,
      handle: startX + colWidths.rank + colWidths.name,
      rating: startX + colWidths.rank + colWidths.name + colWidths.handle,
      solved: startX + colWidths.rank + colWidths.name + colWidths.handle + colWidths.rating,
      last30: startX + colWidths.rank + colWidths.name + colWidths.handle + colWidths.rating + colWidths.solved,
      longest: startX + colWidths.rank + colWidths.name + colWidths.handle + colWidths.rating + colWidths.solved + colWidths.last30,
      gRank: startX + colWidths.rank + colWidths.name + colWidths.handle + colWidths.rating + colWidths.solved + colWidths.last30 + colWidths.longest
    };

    let y = doc.y + 10;
    const rowHeight = 36;

    // Header
    doc.save();
    doc.rect(startX - 6, y - 6, totalWidth + 12, rowHeight + 8).fill("#eeeeee");
    doc.fillColor("black").font("Helvetica-Bold").fontSize(10);
    doc.text("Rank",   colX.rank,   y, { width: colWidths.rank,   align: "left"  });
    doc.text("Name",   colX.name,   y, { width: colWidths.name,   align: "left"  });
    doc.text("Handle", colX.handle, y, { width: colWidths.handle, align: "left"  });
    doc.text("Rating", colX.rating, y, { width: colWidths.rating, align: "right" });
    doc.text("Solved", colX.solved, y, { width: colWidths.solved, align: "right" });
    doc.text("Last 30d", colX.last30, y, { width: colWidths.last30, align: "right" });
    doc.text("Longest Streak", colX.longest, y, { width: colWidths.longest, align: "right" });
    doc.text("Global Rank", colX.gRank, y, { width: colWidths.gRank, align: "right" });
    doc.restore();
    y += rowHeight + 6;

    // Divider
    doc.moveTo(startX - 6, y - 6).lineTo(startX - 6 + totalWidth + 12, y - 6).stroke();

    // Rows
    doc.font("Helvetica").fontSize(9);
    for (let i = 0; i < finalResults.length; i++) {
      const row = finalResults[i];

      // page break
      if (y + rowHeight > doc.page.height - doc.page.margins.bottom - 20) {
        doc.addPage({ size: "A4", layout: "landscape", margin: 50 });
        y = doc.y + 10;
        // Re-draw header on new page
        doc.save();
        doc.rect(startX - 6, y - 6, totalWidth + 12, rowHeight + 8).fill("#eeeeee");
        doc.fillColor("black").font("Helvetica-Bold").fontSize(10);
        doc.text("Rank",   colX.rank,   y, { width: colWidths.rank,   align: "left"  });
        doc.text("Name",   colX.name,   y, { width: colWidths.name,   align: "left"  });
        doc.text("Handle", colX.handle, y, { width: colWidths.handle, align: "left"  });
        doc.text("Rating", colX.rating, y, { width: colWidths.rating, align: "right" });
        doc.text("Solved", colX.solved, y, { width: colWidths.solved, align: "right" });
        doc.text("Last 30d", colX.last30, y, { width: colWidths.last30, align: "right" });
        doc.text("Longest Streak", colX.longest, y, { width: colWidths.longest, align: "right" });
        doc.text("Global Rank", colX.gRank, y, { width: colWidths.gRank, align: "right" });
        doc.restore();
        y += rowHeight + 6;
        doc.moveTo(startX - 6, y - 6).lineTo(startX - 6 + totalWidth + 12, y - 6).stroke();
      }

      // Alt row
      doc.save();
      doc.rect(startX - 6, y - 4, totalWidth + 12, rowHeight + 6).fill(i % 2 ? "#fafafa" : "#ffffff");
      doc.restore();

      // Cells
      doc.fillColor("black");
      doc.text(String(row.rank), colX.rank, y, { width: colWidths.rank, align: "left" });
      doc.text(row.name || "-", colX.name, y, { width: colWidths.name, align: "left" });
      doc.text(row.handle || "-", colX.handle, y, { width: colWidths.handle, align: "left" });
      doc.text(String(row.rating || 0), colX.rating, y, { width: colWidths.rating, align: "right" });
      doc.text(String(row.problemsSolved || 0), colX.solved, y, { width: colWidths.solved, align: "right" });
      doc.text(String(row.solvedLast30Days || 0), colX.last30, y, { width: colWidths.last30, align: "right" });
      doc.text(String(row.longestStreakDays || 0), colX.longest, y, { width: colWidths.longest, align: "right" });
      doc.text(row.globalRank ? String(row.globalRank) : "-", colX.gRank, y, { width: colWidths.gRank, align: "right" });

      y += rowHeight;
    }

    doc.end();
  } catch (error) {
    console.error("PROCESS ERROR:", error);
    if (!res.headersSent) res.status(500).json({ message: "Server error processing file" });
  }
});

module.exports = router;
