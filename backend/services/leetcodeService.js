// backend/services/leetcodeService.js
const axios = require('axios');

function extractHandle(input) {
  if (!input) return "";
  const match = input.match(/leetcode\.com\/u\/([a-zA-Z0-9_\-]+)/i);
  if (match) return match[1];
  return input.trim();
}

function deriveActivityMetrics(calendar) {
  try {
    if (!calendar) {
      return { solvedLast30Days: 0, currentStreakDays: 0, longestStreakDays: 0, lastActiveDaysAgo: null };
    }

    let calObj = calendar;
    if (typeof calendar === 'string') {
      try { calObj = JSON.parse(calendar); } catch { calObj = null; }
    }
    if (!calObj || Object.keys(calObj).length === 0) {
      return { solvedLast30Days: 0, currentStreakDays: 0, longestStreakDays: 0, lastActiveDaysAgo: null };
    }

    const timestamps = Object.keys(calObj)
      .map(k => Number(k))
      .filter(n => !Number.isNaN(n))
      .sort((a, b) => a - b);

    if (timestamps.length === 0) {
      return { solvedLast30Days: 0, currentStreakDays: 0, longestStreakDays: 0, lastActiveDaysAgo: null };
    }

    const msToDay = (ms) => new Date(ms).toISOString().slice(0, 10);
    const dayCounts = new Map();
    for (const ts of timestamps) {
      const day = msToDay(ts * 1000);
      dayCounts.set(day, (dayCounts.get(day) || 0) + (calObj[ts] || 0));
    }

    const today = new Date();
    const todayKey = today.toISOString().slice(0, 10);

    // solvedLast30Days (inclusive)
    const start = new Date(today);
    start.setDate(today.getDate() - 29);
    let solvedLast30Days = 0;
    for (let d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) {
      const key = d.toISOString().slice(0, 10);
      solvedLast30Days += (dayCounts.get(key) || 0);
    }

    // Streak calculation from first activity to today
    const sortedDays = [...dayCounts.keys()].sort();
    const firstDayStr = sortedDays[0];
    const firstDay = new Date(firstDayStr);
    let run = 0, longest = 0, current = 0;
    for (let d = new Date(firstDay); d <= today; d.setDate(d.getDate() + 1)) {
      const key = d.toISOString().slice(0, 10);
      const hasSolve = (dayCounts.get(key) || 0) > 0;
      if (hasSolve) {
        run += 1;
        if (run > longest) longest = run;
      } else {
        run = 0;
      }
      if (key === todayKey) current = run;
    }

    // last active days ago
    const lastTs = timestamps[timestamps.length - 1];
    const diffDays = Math.floor((Date.now() - lastTs * 1000) / (1000 * 60 * 60 * 24));

    return {
      solvedLast30Days,
      currentStreakDays: current,
      longestStreakDays: longest,
      lastActiveDaysAgo: diffDays
    };
  } catch (e) {
    return { solvedLast30Days: 0, currentStreakDays: 0, longestStreakDays: 0, lastActiveDaysAgo: null };
  }
}

async function fetchLeetCodeData(username) {
  username = extractHandle(username);
  const headers = { 'Content-Type': 'application/json', 'User-Agent': 'Mozilla/5.0 (Node.js)' };

  // Combined query using fields we know exist: userContestRanking, userContestRankingHistory, matchedUser
  const combinedQuery = `
    query UserBundle($username: String!) {
      userContestRanking(username: $username) {
        rating
        globalRanking
        topPercentage
      }
      userContestRankingHistory(username: $username) {
        rating
      }
      matchedUser(username: $username) {
        profile { realName countryName ranking }
        submitStatsGlobal { acSubmissionNum { difficulty count } }
        submissionCalendar
      }
    }
  `;

  try {
    const resp = await axios.post('https://leetcode.com/graphql',
      { query: combinedQuery, variables: { username } },
      { headers, timeout: 15000 });

    if (resp.status !== 200 || resp.data?.errors || !resp.data?.data) {
      console.warn(`LeetCode combined query returned non-200/errors for ${username}`, resp.data?.errors || resp.status);
      throw new Error('combined_query_failed');
    }

    const d = resp.data.data;

    // If matchedUser missing (user not found or private), fallback later
    if (!d.matchedUser) {
      console.warn(`LeetCode combined data missing matchedUser for ${username}`);
      throw new Error('no_matched_user');
    }

    // rating: prefer userContestRanking.rating else take latest from history
    const ratingRaw = d.userContestRanking?.rating ??
                      (Array.isArray(d.userContestRankingHistory) && d.userContestRankingHistory.length > 0 ? d.userContestRankingHistory[d.userContestRankingHistory.length - 1]?.rating : undefined) ??
                      0;
    const rating = Math.ceil(Number(ratingRaw) || 0);

    // problemsSolved: try to use 'All' row if present; else sum easy/medium/hard
    const acArr = d.matchedUser?.submitStatsGlobal?.acSubmissionNum || [];
    let problemsSolved = 0;
    if (Array.isArray(acArr) && acArr.length) {
      // Look for an 'All' row (some schemas include it)
      const allRow = acArr.find(it => (it?.difficulty || '').toLowerCase() === 'all');
      if (allRow) problemsSolved = Number(allRow.count || 0);
      else {
        let easy = 0, medium = 0, hard = 0;
        for (const item of acArr) {
          const diff = (item?.difficulty || '').toLowerCase();
          const cnt = Number(item?.count || 0);
          if (diff === 'easy') easy = cnt;
          else if (diff === 'medium') medium = cnt;
          else if (diff === 'hard') hard = cnt;
        }
        problemsSolved = easy + medium + hard;
      }
    }

    // global rank: try contest ranking then profile ranking
    const globalRank = Number(d.userContestRanking?.globalRanking ?? d.matchedUser?.profile?.ranking ?? 0);

    const activity = deriveActivityMetrics(d.matchedUser?.submissionCalendar);

    return {
      username,
      rating,
      problemsSolved,
      globalRank,
      activity
    };
  } catch (errPrimary) {
    // Log what failed
    console.warn(`Primary LeetCode fetch failed for ${username}:`, errPrimary.message);
    if (errPrimary.response && errPrimary.response.data) {
      console.warn('Primary response data:', JSON.stringify(errPrimary.response.data).slice(0, 2000));
    }

    // Fallback: two smaller queries (no userContestRankingInfo)
    try {
      // contest info (userContestRanking)
      const contestQ = `
        query ($username: String!) {
          userContestRanking(username: $username) {
            rating
            globalRanking
            topPercentage
          }
          userContestRankingHistory(username: $username) {
            rating
          }
        }`;
      const contestRes = await axios.post('https://leetcode.com/graphql',
        { query: contestQ, variables: { username } },
        { headers, timeout: 10000 });

      // matchedUser for submitStatsGlobal + submissionCalendar + profile.ranking
      const userQ = `
        query ($username: String!) {
          matchedUser(username: $username) {
            submitStatsGlobal { acSubmissionNum { difficulty count } }
            submissionCalendar
            profile { ranking }
          }
        }`;
      const userRes = await axios.post('https://leetcode.com/graphql',
        { query: userQ, variables: { username } },
        { headers, timeout: 10000 });

      const contestData = contestRes.data?.data?.userContestRanking ?? {};
      const hist = contestRes.data?.data?.userContestRankingHistory ?? [];
      const userData = userRes.data?.data?.matchedUser ?? {};

      const ratingRaw = contestData?.rating ?? (hist.length ? hist[hist.length - 1]?.rating : 0) ?? 0;
      const rating = Math.ceil(Number(ratingRaw) || 0);

      const acArr = userData?.submitStatsGlobal?.acSubmissionNum || [];
      let problemsSolved = 0;
      if (Array.isArray(acArr) && acArr.length) {
        const allRow = acArr.find(it => (it?.difficulty || '').toLowerCase() === 'all');
        if (allRow) problemsSolved = Number(allRow.count || 0);
        else {
          let easy = 0, medium = 0, hard = 0;
          for (const item of acArr) {
            const diff = (item?.difficulty || '').toLowerCase();
            const cnt = Number(item?.count || 0);
            if (diff === 'easy') easy = cnt;
            else if (diff === 'medium') medium = cnt;
            else if (diff === 'hard') hard = cnt;
          }
          problemsSolved = easy + medium + hard;
        }
      }

      const globalRank = Number(contestData?.globalRanking ?? userData?.profile?.ranking ?? 0);
      const activity = deriveActivityMetrics(userData?.submissionCalendar);

      return {
        username,
        rating,
        problemsSolved,
        globalRank,
        activity
      };
    } catch (errFallback) {
      console.error(`Fallback LeetCode fetch failed for ${username}:`, errFallback.message);
      if (errFallback.response && errFallback.response.data) {
        console.error('Fallback response data:', JSON.stringify(errFallback.response.data).slice(0, 2000));
      }
      // final safe fallback
      return {
        username,
        rating: 0,
        problemsSolved: 0,
        globalRank: 0,
        activity: { solvedLast30Days: 0, currentStreakDays: 0, longestStreakDays: 0, lastActiveDaysAgo: null }
      };
    }
  }
}

module.exports = { fetchLeetCodeData };
