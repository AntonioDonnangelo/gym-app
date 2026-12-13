// Calcoli nutrizionali per la ricomposizione corporea.
export const MACROS = [
  { key: 'kcal', label: 'Calorie', unit: 'kcal', target: 'kcalTarget', d: 0 },
  { key: 'protein_g', label: 'Proteine', unit: 'g', target: 'proteinTarget', d: 0 },
  { key: 'carbs_g', label: 'Carboidrati', unit: 'g', target: 'carbsTarget', d: 0 },
  { key: 'fat_g', label: 'Grassi', unit: 'g', target: 'fatTarget', d: 0 },
];

export const ACTIVITY = [
  { v: 1.2, label: 'Sedentario (lavoro seduto, poco movimento)' },
  { v: 1.375, label: 'Leggero (2-3 allenamenti/settimana)' },
  { v: 1.55, label: 'Moderato (3-5 allenamenti + passi)' },
  { v: 1.725, label: 'Alto (6+ allenamenti o lavoro fisico)' },
];

export const sumMacros = list => {
  const t = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  for (const x of list) for (const k in t) t[k] += Number(x[k]) || 0;
  return t;
};

// Obiettivi per ricomposizione: leggero deficit (~12% sotto il fabbisogno),
// proteine alte (2 g/kg, o 2,4 g/kg di massa magra se nota), grassi 0,8 g/kg, resto carboidrati.
export function recompTargets({ sex, birthYear, height, weight, bodyFat, activity }) {
  if (!weight || !height || !birthYear || !sex) return null;
  const age = new Date().getFullYear() - birthYear;
  const bmr = 10 * weight + 6.25 * height - 5 * age + (sex === 'F' ? -161 : 5);
  const tdee = bmr * (activity || 1.375);
  const kcal = Math.round((tdee * 0.88) / 50) * 50;
  const protein = Math.round(bodyFat ? Math.max(weight * (1 - bodyFat / 100) * 2.4, weight * 1.8) : weight * 2);
  const fat = Math.round(weight * 0.8);
  const carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
  return { kcalTarget: kcal, proteinTarget: protein, carbsTarget: carbs, fatTarget: fat, tdee: Math.round(tdee) };
}
