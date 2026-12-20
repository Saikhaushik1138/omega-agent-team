const records = new Map([
  ["A1001", { name: "Arin Velora", score: 87 }],
  ["A1002", { name: "Mira Calden", score: 92 }],
  ["A1003", { name: "Tavin Rell", score: 76 }],
  ["A1004", { name: "Lena Vossin", score: 95 }],
  ["A1005", { name: "Kiran Delmar", score: 83 }],
  ["A1006", { name: "Elora Niven", score: 71 }],
  ["A1007", { name: "Daren Solvik", score: 89 }],
  ["A1008", { name: "Nia Corven", score: 98 }],
  ["A1009", { name: "Rohan Elwick", score: 74 }],
  ["A1010", { name: "Sena Marlowe", score: 81 }],
  ["A1011", { name: "Jorin Vale", score: 68 }],
  ["A1012", { name: "Alina Crest", score: 94 }],
  ["A1013", { name: "Devon Halric", score: 85 }],
  ["A1014", { name: "Talia Brenn", score: 79 }],
  ["A1015", { name: "Ishan Norvel", score: 91 }],
  ["A1016", { name: "Freya Dalen", score: 65 }],
  ["A1017", { name: "Kael Merrin", score: 88 }],
  ["A1018", { name: "Zara Fenwick", score: 97 }],
  ["A1019", { name: "Nolan Trevik", score: 73 }],
  ["A1020", { name: "Priya Selwyn", score: 86 }],
  ["A1021", { name: "Evan Lorric", score: 77 }],
  ["A1022", { name: "Anya Varden", score: 93 }],
  ["A1023", { name: "Rian Kelvor", score: 82 }],
  ["A1024", { name: "Leora Ashven", score: 90 }],
]);

export const ids = [...records.keys()];

export function resultFor(id) {
  const record = records.get(id);

  if (!record) return null;

  return {
    id,
    name: record.name,
    score: record.score,
    subject: "Computing",
  };
}
