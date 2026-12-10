// Placeholder titles for when no API keys are configured (smoke tests, a
// preview without tools/build). Clearly labelled so they never pass for real data.
(function () {
  "use strict";
  var Home = window.Home;
  Home.samples = [];
  for (var i = 1; i <= 12; i++) {
    Home.samples.push({
      key: (i % 2 ? "movie" : "tv") + ":sample" + i,
      type: i % 2 ? "movie" : "tv",
      id: "sample" + i,
      title: "Sample title " + i,
      year: String(2014 + i),
      overview: "Sample data: run tools/build to load real titles.",
      backdrop: "",
      backdropLarge: "",
      stars: Math.round((2.5 + (i % 5) * 0.5) * 10) / 10,
      genres: [18],
    });
  }
  Home.sampleScores = function (title) {
    var n = Number(String(title.id).replace(/\D/g, "")) || 1;
    return { rtCritic: 60 + n * 3, rtAudience: 55 + n * 3, imdb: 6 + (n % 4) * 0.5, metacritic: n % 3 ? 50 + n * 3 : null };
  };
})();
