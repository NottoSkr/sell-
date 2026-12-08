// Known traders, each checked by hand against their own public Pump.fun profile, which links the
// wallet to their X account. Only wallets whose profile shows a linked X handle go in this list.
// Exception: entries without `x` were confirmed from the Pump.fun app directly but have no linked X,
// so only their Pump.fun username is shown.
// Source for every entry: https://pump.fun/profile/<wallet>. Add more the same way.
// `pfp`: optional picture link (e.g. the image from their pump.fun profile, added by hand). Without it, the X avatar is used.
export type Kol = { name: string; x?: string; pfp?: string };

export const KOLS: Record<string, Kol> = {
  "6a7igBmQv8i2d6GhojijpVatGrsrMCUXKSNz4gQoDz3v": { name: "Ansem", x: "blknoiz06" },
  "5YRgrP3mjGzrzirYYN5HAQH19cTYREYwGxW6XRJQUzij": { name: "Slingoor", x: "slingoorio" },
  "6DQAGJT7VZPVBsuG4kn3AvpyHCEi7B2RFFvMZdbqQqqP": { name: "Cupsey", x: "Cupseyy" },
  "8MaVa9kdt3NW4Q5HyNAm1X5LbR8PQRVDc1W8NMVK88D5": { name: "Daumen", x: "daumenxyz" },
  "C5FuhpiezHH6b1bR7eSF5fT4dNsEMzwNcEVvpKggXJq1": { name: "Gake", x: "Ga__ke" },
  "4BdKaxN8G6ka4GYtQQWk4G4dZRUTX2vQH9GcXdBREFUk": { name: "Jijo", x: "jijo_exe" },
  "9yYya3F5EJoLnBNKW6z4bZvyQytMXzDcpU5D6yYr4jqL": { name: "Loopierr", x: "Loopierr" },
  "DuQabFqdC9eeBULVa7TTdZYxe8vK8ct5DZr4Xcf7docy": { name: "Orangie", x: "orangie" },
  "J23qr98GjGJJqKq9CBEnyRhHbmkaVxtTJNNxKu597wsA": { name: "gr3gg", x: "gr3gor14n" },
  "Be24Gbf5KisDk1LcWWZsBn8dvB816By7YzYF5zWZnRR6": { name: "chairman", x: "Chairman_DN" },
  "EnPjBjzy6zaufzpZ2m3Q8nPS3KpyiRxNLKtcSiMYwWCa": { name: "collectible", x: "collectible" },
  "5hAgYC8TJCcEZV7LTXAzkTrm7YL29YXyQQJPCNrG84zM": { name: "schoen", x: "Schoen_xyz" },
  "DdM1tyCdoEyoxYYmGMjdf5rRPcpmj3UzZTpE7ScuTf7d": { name: "FlippingProfits", x: "Flippingprofits" },
  "9BMzTpSo4URse1oN666pmexhdjpU1vA5p7LtroCFQdLU": { name: "Aurelius", x: "Aurelius0121" },
  "87rRdssFiTJKY4MGARa4G5vQ31hmR7MxSmhzeaJ5AAxJ": { name: "Dior", x: "Dior100x" },
  "2M2vLX34LXMg24dMEnjWHvRXS1tshpEDRWzmXgV8ENNZ": { name: "SossaDotKek", x: "GeoffO7" },
  "4ugDhHJ8XDXAeABmrNmGffFaLbJb9BkPyiFGVSV9ocwo": { name: "The__Solstice", x: "The__Solstice" },
  "Bmi9zf27MNN5pjCtyv2Y15TDQoYgcbcmPTxvEoQ6UwWs": { name: "Crypto_Keys", x: "crypto__keys" },
  "21rgbFW6sujQovCw3qt6R2EdE97Yzzvk8sSc37Bb72Cm": { name: "hexiecs", x: "hexiecs" },
  "4DdrfiDHpmx55i4SPssxVzS9ZaKLb8qr45NKY9Er9nNh": { name: "TheMisterTurtle", x: "TheMisterTurtle" },
  "6HJetMbdHBuk3mLUainxAPpBpWzDgYbHGTS2TqDAUSX2": { name: "onlyljc", x: "OnlyLJC" },
  "7fEXteaTtmX1uR8fpChEXsevM4icH5vq8LNL9dzDupX2": { name: "croakie", x: "croakie_" },
  "AK18Ru6UzvbhBWcfnhALuMM4hSXvyDCmvMkrZD3QQqrU": { name: "zinc", x: "zinceth" },
  "FNcrF6nt9BXswJrHom4hNmXCeW9no2C8wKh5UqdP8ueu": { name: "archelon", x: "berdushsol" },
  "D1H83ueSw5Nxy5okxH7VBfV4jRnqAK5Mm1tm3JAj3m5t": { name: "jeets", x: "ieatjeets" },
  "2jgmHtkCkJXm3Xq4dp9DgippkQjXLK3rhaREAz7oG7s7": { name: "six666888eight", x: "six666888eight" },
  "Fv7ubG15npHzRTKqg8AkAwNNMLaaTgecGWt3yoTmfUWT": { name: "realgainzy", x: "gainzy222" },
  "AAcnkt8u8NgZBAPY5eUTSSc4oeHZNfB6dXsV1yWf8YSC": { name: "CryptoGodJohn", x: "CryptoGodJohn" },
  "24L6uekgvsQRgT41DZRhahEAAVnkseTT7x4qyigC3HvH": { name: "Nexybtw", x: "Nexybtw" },
  "6DtEedWf9Wk5hA7Xth82Eq441yf5DA4aGLqaQAVfDokm": { name: "alonalon" },
  "6hcX7fVMzeRpW3d7XhFsxYw2CuePfgSMmouZxSiNLj1U": { name: "Ataberkkkk", x: "ataberk", pfp: "https://socialimages.pump.fun/profile-images/30aafe77-0e70-4ba1-8967-76e37d84a24f/a004ac30-6056-4422-acca-1d4bf32dadbf" },
  "AcoNeFQsTPYs7ZrH8RMWaxxGJTTQJJ4H5aTXmptaz5UK": { name: "ily", x: "ilyunow", pfp: "https://socialimages.pump.fun/profile-images/e77e7b24-34ee-4a1e-9966-3fa8c27f46e8/31e23ab5-e4ee-400f-a0fc-6757babc565d" },
  "9qpucJgTkTVSbMPksG4fequu9STgFxr9AQmLN25MwiBV": { name: "FrostxXBT", x: "FrostxXBT", pfp: "https://socialimages.pump.fun/profile-images/19270fd5-9eda-42ea-bd94-6bb9edb381bc/d0898483-2ac0-48b1-9355-f6c06d971fc1" },
  "9Hzn1UBizDV62psvzcCEFpXj9qoRALPeU9nmu7XrUd3F": { name: "chiefdom", pfp: "https://socialimages.pump.fun/profile-images/d7506afa-2221-4491-97ff-3afc316bfbca/6b4576d9-0427-4617-88d0-60d27a9d0121" },
  "9mNdTGr1mw5KkFBwdBXXdYDWsHDsG6pruQFNqwuPBRxj": { name: "moneyman1104", x: "moneymancalls", pfp: "https://socialimages.pump.fun/profile-images/7821328a-b6a0-4540-b954-df65da8b80fe/f90dc0c4-416a-47f4-96f8-4c82a0163412" },
  "3eviZ5p4H3X11yGpedXmfeRtYGbDFa14s88fuFSVjC7o": { name: "DAGHXST", pfp: "https://socialimages.pump.fun/profile-images/6067fb11-f9c2-4ebd-acf8-52cf0f7a94c6/bb203e5f-d87b-469e-ae81-9b0b6350086f" },
  "HveMzMSPhUk8JZjV7Vaw8KzujUpbMDyCrbxmJVMBKW1M": { name: "DrZ11", x: "akamellow01", pfp: "https://socialimages.pump.fun/profile-images/6f3a6f83-6a43-4186-aaa0-1ba3de2e169b/e59ab2e4-5a2f-43ce-84a1-3a2ed7a84b73" },
  "D4CSsDUsaDXYmsn2kjds9mvdy6yP9B8tQ4Ns5NNRnXkv": { name: "Goodcallouts", pfp: "https://socialimages.pump.fun/profile-images/fc596400-029e-445e-a725-c1a72f4e6b9a/d07defa2-45ea-4c0e-9d14-d4094aa1c59e" },
  "pXGQ6J2ziRCvmYSLTT55FASf2jSHeCD6gju5xka31yV": { name: "daddychilllll", pfp: "https://socialimages.pump.fun/profile-images/pXGQ6J2ziRCvmYSLTT55FASf2jSHeCD6gju5xka31yV/feb8eda8-a1da-48fd-9cf5-4d33349a0761.gif" },
};
