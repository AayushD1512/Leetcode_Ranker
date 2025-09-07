// backend/routes/leetcodeRoutes.js
const express = require('express');
const router = express.Router();
const { fetchLeetCodeData } = require('../services/leetcodeService');

router.post('/fetch-data', async (req, res) => {
    try {
        const { students } = req.body; // [{ name: "", handle: "" }]
        if (!students || !Array.isArray(students)) {
            return res.status(400).json({ error: "Invalid students array" });
        }

        const results = [];
        for (const student of students) {
            const data = await fetchLeetCodeData(student.handle);
            results.push({ name: student.name, ...data });
        }

        // Sort by rating first, then problems solved
        results.sort((a, b) => {
            if (b.rating === a.rating) {
                return b.problemsSolved - a.problemsSolved;
            }
            return b.rating - a.rating;
        });

        res.json(results);
    } catch (error) {
        console.error("❌ Error:", error);
        res.status(500).json({ error: "Internal server error" });
    }
});

module.exports = router;
