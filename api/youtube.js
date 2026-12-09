
const API_BASE = "https://www.googleapis.com/youtube/v3";

function send(res, status, data) {
  res.status(status).json(data);
}

async function youtubeRequest(endpoint, params) {
  const url = new URL(`${API_BASE}/${endpoint}`);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  url.searchParams.set("key", process.env.YOUTUBE_API_KEY);

  const response = await fetch(url);
  const data = await response.json();

  if (!response.ok) {
    const error = data.error?.message || "YouTube API request failed.";
    throw new Error(error);
  }

  return data;
}

function formatDuration(iso) {
  const match = iso?.match(
    /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/
  );

  if (!match) return "";

  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);

  if (hours) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function mapVideo(video) {
  return {
    id: video.id,
    title: video.snippet?.title || "Untitled",
    channel: video.snippet?.channelTitle || "Unknown channel",
    channelId: video.snippet?.channelId || "",
    description: video.snippet?.description || "",
    thumbnail:
      video.snippet?.thumbnails?.maxres?.url ||
      video.snippet?.thumbnails?.high?.url ||
      video.snippet?.thumbnails?.medium?.url ||
      video.snippet?.thumbnails?.default?.url ||
      "",
    publishedAt: video.snippet?.publishedAt || "",
    views: Number(video.statistics?.viewCount || 0),
    duration: formatDuration(video.contentDetails?.duration),
  };
}

async function getVideoDetails(ids) {
  if (!ids.length) return [];

  const data = await youtubeRequest("videos", {
    part: "snippet,statistics,contentDetails",
    id: ids.join(","),
  });

  return data.items.map(mapVideo);
}

async function getPopular() {
  const data = await youtubeRequest("videos", {
    part: "snippet,statistics,contentDetails",
    chart: "mostPopular",
    regionCode: process.env.YOUTUBE_REGION || "BG",
    maxResults: 24,
  });

  return data.items.map(mapVideo);
}

async function searchVideos(query) {
  const results = await youtubeRequest("search", {
    part: "snippet",
    type: "video",
    q: query,
    maxResults: 24,
    order: "relevance",
  });

  const ids = results.items
    .map(item => item.id?.videoId)
    .filter(Boolean);

  return getVideoDetails(ids);
}

async function getRelated(videoId) {
  const original = await getVideoDetails([videoId]);

  if (!original.length) return [];

  const video = original[0];

  const query = `${video.title} ${video.channel}`;

  const results = await youtubeRequest("search", {
    part: "snippet",
    type: "video",
    q: query,
    maxResults: 13,
    order: "relevance",
  });

  const ids = results.items
    .map(item => item.id?.videoId)
    .filter(id => id && id !== videoId);

  return getVideoDetails(ids.slice(0, 12));
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return send(res, 405, { error: "Method not allowed." });
  }

  res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");

  if (!process.env.YOUTUBE_API_KEY) {
    return send(res, 500, {
      error: "YouTube API key is not configured on the server.",
    });
  }

  const action = req.query.action || "popular";

  try {
    let videos;

    if (action === "popular") {
      videos = await getPopular();
    } else if (action === "search") {
      const query = String(req.query.q || "").trim();

      if (!query) {
        return send(res, 400, { error: "Enter a search query." });
      }

      if (query.length > 200) {
        return send(res, 400, { error: "Search query is too long." });
      }

      videos = await searchVideos(query);
    } else if (action === "related") {
      const id = String(req.query.id || "");

      if (!/^[a-zA-Z0-9_-]{11}$/.test(id)) {
        return send(res, 400, { error: "Invalid video ID." });
      }

      videos = await getRelated(id);
    } else {
      return send(res, 400, { error: "Unknown action." });
    }

    return send(res, 200, { videos });
  } catch (error) {
    console.error("YouTube API error:", error.message);

    return send(res, 502, {
      error: error.message || "Unable to contact YouTube.",
    });
  }
}
