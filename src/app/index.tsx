// Start: the slate list when signed in on the chosen server, else the welcome screen.
import { Redirect } from 'expo-router'
import { ActivityIndicator, View } from 'react-native'
import { useSession } from '@/ui/session'
import { useTheme } from '@/ui/theme'

export default function Start() {
  const { ready, session } = useSession()
  const t = useTheme()
  if (!ready)
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: t.bg }}>
        <ActivityIndicator />
      </View>
    )
  return <Redirect href={session ? '/slates' : '/welcome'} />
}
