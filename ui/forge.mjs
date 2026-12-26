import { view, requestJira, router } from "@forge/bridge";
export const preview = false;
export async function project() {
  return (await view.getContext()).extension.project;
}
export const request = requestJira;
export async function openIssue(key) {
  await router.open("/browse/" + encodeURIComponent(key));
}
