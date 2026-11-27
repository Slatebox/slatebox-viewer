// /present/<shareId>: open the slate presenting. Like /canvas, only Slatebox Cloud's links reach here.
import { Redirect, useLocalSearchParams } from 'expo-router'
import identity from '../../../identity'

export default function PresentLink() {
  const { shareId } = useLocalSearchParams<{ shareId: string }>()
  return <Redirect href={{ pathname: '/open', params: { server: identity.cloudOrigin, slate: shareId, present: '1' } }} />
}
