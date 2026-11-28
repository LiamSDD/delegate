import { COUNT_KEY } from "./counter";

chrome.runtime.onInstalled.addListener(() => {
  void chrome.storage.local.set({ [COUNT_KEY]: 0 });
});
