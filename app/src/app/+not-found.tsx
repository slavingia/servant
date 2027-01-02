import { Redirect } from "expo-router";

/** An address this app doesn't have, such as a bookmark to a page that was removed: start where the app starts. */
export default function NotFound() {
  return <Redirect href="/" />;
}
