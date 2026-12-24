export const buffetPrices = { veg: 599, nonVeg: 899 } as const;

export function buffetTotal(veg: number, nonVeg: number) {
  return veg * buffetPrices.veg + nonVeg * buffetPrices.nonVeg;
}
