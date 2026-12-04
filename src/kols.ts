// Known traders, each checked by hand against their own public Pump.fun profile, which links the
// wallet to their X account. Only wallets whose profile shows a linked X handle go in this list.
// Source for every entry: https://pump.fun/profile/<wallet>. Add more the same way.
export type Kol = { name: string; x: string };

export const KOLS: Record<string, Kol> = {
  "6a7igBmQv8i2d6GhojijpVatGrsrMCUXKSNz4gQoDz3v": { name: "Ansem", x: "blknoiz06" },
  "5YRgrP3mjGzrzirYYN5HAQH19cTYREYwGxW6XRJQUzij": { name: "Slingoor", x: "slingoorio" },
  "6DQAGJT7VZPVBsuG4kn3AvpyHCEi7B2RFFvMZdbqQqqP": { name: "Cupsey", x: "Cupseyy" },
  "8MaVa9kdt3NW4Q5HyNAm1X5LbR8PQRVDc1W8NMVK88D5": { name: "Daumen", x: "daumenxyz" },
  "C5FuhpiezHH6b1bR7eSF5fT4dNsEMzwNcEVvpKggXJq1": { name: "Gake", x: "Ga__ke" },
  "4BdKaxN8G6ka4GYtQQWk4G4dZRUTX2vQH9GcXdBREFUk": { name: "Jijo", x: "jijo_exe" },
  "9yYya3F5EJoLnBNKW6z4bZvyQytMXzDcpU5D6yYr4jqL": { name: "Loopierr", x: "Loopierr" },
  "DuQabFqdC9eeBULVa7TTdZYxe8vK8ct5DZr4Xcf7docy": { name: "Orangie", x: "orangie" },
};
