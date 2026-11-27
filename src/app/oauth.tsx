// The sign-in's return address (<scheme>://oauth). The system browser hands the result straight to
// the waiting sign-in (expo-web-browser); if the app is opened on it anyway, go home.
import { Redirect } from 'expo-router'

export default function OAuthReturn() {
  return <Redirect href="/" />
}
