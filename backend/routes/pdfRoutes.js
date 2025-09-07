// backend/routes/pdfRoutes.js
const express = require("express");
const PDFDocument = require("pdfkit");

const router = express.Router();

router.post("/", (req, res) => {
  try {
    const { rankings } = req.body;

    if (!rankings || rankings.length === 0) {
      return res.status(400).json({ message: "No rankings data provided" });
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "attachment; filename=rankings.pdf");

    const doc = new PDFDocument({ margin: 50 });
    doc.pipe(res);

    // Title
    doc.fontSize(20).text("LeetCode Rankings", { align: "center", underline: true });
    doc.moveDown();

    // Column positions
    const colRank = 50;
    const colName = 100;
    const colHandle = 250;
    const colRating = 400;
    const colSolved = 480;

    // Header row
    doc.font("Helvetica-Bold").fontSize(12);
    doc.text("Rank", colRank, doc.y);
    doc.text("Name", colName, doc.y);
    doc.text("Handle", colHandle, doc.y);
    doc.text("Rating", colRating, doc.y);
    doc.text("Problems Solved", colSolved, doc.y);
    doc.moveDown(0.5);

    // Horizontal line under header
    doc.moveTo(colRank, doc.y).lineTo(550, doc.y).stroke();
    doc.moveDown(0.5);

    // Data rows
    doc.font("Helvetica").fontSize(12);
    rankings.forEach((user) => {
      doc.text(user.rank, colRank, doc.y);
      doc.text(user.name, colName, doc.y);
      doc.text(user.handle, colHandle, doc.y);

      // Round rating up to nearest integer
      const roundedRating = Math.ceil(user.rating);
      doc.text(roundedRating.toString(), colRating, doc.y);

      doc.text(user.problemsSolved.toString(), colSolved, doc.y);

      doc.moveDown(0.5);

      // Add a line after each row
      doc.moveTo(colRank, doc.y).lineTo(550, doc.y).stroke();
      doc.moveDown(0.2);
    });

    doc.end();
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Error generating PDF" });
  }
});

module.exports = router;
