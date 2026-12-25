/** Whole rupees with Indian digit grouping: ₹1,50,000 */
export const formatInr = (amount: number): string => `₹${amount.toLocaleString('en-IN')}`;
