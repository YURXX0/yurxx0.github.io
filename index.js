import { definePlugin } from '@unbound-app/api';
import { findByStoreName, findByProps } from '@unbound-app/api/metro';
import { storage } from '@unbound-app/api/storage';
import { toasts } from '@unbound-app/api/toasts';
import { React, ReactNative } from '@unbound-app/api/metro/common';

const { View, Text, ScrollView, Switch, TouchableOpacity, TextInput, Alert } = ReactNative;

const GuildStore = findByStoreName('GuildStore');
const UserStore = findByStoreName('UserStore');
const GuildActions = findByProps('leaveGuild');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function SettingsPanel() {
  const [, forceUpdate] = React.useReducer((x) => x + 1, 0);
  const [search, setSearch] = React.useState('');
  const [running, setRunning] = React.useState(false);
  const [progress, setProgress] = React.useState('');

  const currentUserId = UserStore?.getCurrentUser()?.id;
  const guildsMap = GuildStore?.getGuilds?.() ?? {};
  const allGuilds = Object.values(guildsMap).sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  // Map of { [guildId]: true } for servers you want to STAY in
  const keptServers = storage.get('keptServers') ?? {};

  const setKept = (next) => {
    storage.set('keptServers', next);
    forceUpdate();
  };

  const toggleServer = (guildId) => {
    setKept({ ...keptServers, [guildId]: !keptServers[guildId] });
  };

  const keepAll = () => {
    const next = {};
    for (const g of allGuilds) next[g.id] = true;
    setKept(next);
  };

  const clearAll = () => {
    setKept({});
  };

  const filteredGuilds = allGuilds.filter((g) =>
    g.name.toLowerCase().includes(search.toLowerCase())
  );

  const serversToLeave = allGuilds.filter(
    (g) => !keptServers[g.id] && g.ownerId !== currentUserId
  );

  const startLeaving = () => {
    if (!GuildActions?.leaveGuild) {
      toasts.show({
        title: 'Module Error',
        content: 'Could not locate Discord leaveGuild action on this version.',
      });
      return;
    }

    if (serversToLeave.length === 0) {
      toasts.show({
        title: 'Nothing to Leave',
        content: 'Every eligible server is marked to stay.',
      });
      return;
    }

    Alert.alert(
      'Confirm Leave',
      `You will stay in ${allGuilds.length - serversToLeave.length} server(s) and leave ${serversToLeave.length} server(s). Continue?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave Rest',
          style: 'destructive',
          onPress: async () => {
            setRunning(true);
            let left = 0;

            for (const guild of serversToLeave) {
              setProgress(`Leaving ${guild.name} (${left + 1}/${serversToLeave.length})...`);
              try {
                await GuildActions.leaveGuild(guild.id);
                left++;
                await sleep(2500);
              } catch (err) {
                console.error(`Failed to leave ${guild.name}:`, err);
              }
            }

            setRunning(false);
            setProgress('');
            toasts.show({
              title: 'Finished',
              content: `Left ${left} of ${serversToLeave.length} server(s).`,
            });
            forceUpdate();
          },
        },
      ]
    );
  };

  return (
    <ScrollView style={{ flex: 1, padding: 16 }}>
      <Text style={{ color: '#fff', fontSize: 18, fontWeight: 'bold', marginBottom: 4 }}>
        Server Leaver
      </Text>
      <Text style={{ color: '#b5bac1', fontSize: 13, marginBottom: 14 }}>
        Toggle ON the servers you want to STAY in ({allGuilds.length - serversToLeave.length} kept,{' '}
        {serversToLeave.length} will be left). Servers you own cannot be left automatically.
      </Text>

      <TouchableOpacity
        disabled={running}
        onPress={startLeaving}
        style={{
          backgroundColor: running ? '#4e5058' : '#da373c',
          padding: 14,
          borderRadius: 8,
          alignItems: 'center',
          marginBottom: 12,
        }}
      >
        <Text style={{ color: '#fff', fontWeight: 'bold', fontSize: 15 }}>
          {running ? progress || 'Leaving...' : `Leave ${serversToLeave.length} Unselected Server(s)`}
        </Text>
      </TouchableOpacity>

      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
        <TouchableOpacity
          disabled={running}
          onPress={keepAll}
          style={{
            flex: 1,
            backgroundColor: '#2b2d31',
            padding: 10,
            borderRadius: 6,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>Stay in All</Text>
        </TouchableOpacity>
        <TouchableOpacity
          disabled={running}
          onPress={clearAll}
          style={{
            flex: 1,
            backgroundColor: '#2b2d31',
            padding: 10,
            borderRadius: 6,
            alignItems: 'center',
          }}
        >
          <Text style={{ color: '#fff', fontWeight: '600' }}>Unselect All</Text>
        </TouchableOpacity>
      </View>

      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search servers..."
        placeholderTextColor="#80848e"
        style={{
          backgroundColor: '#1e1f22',
          color: '#fff',
          paddingHorizontal: 12,
          paddingVertical: 10,
          borderRadius: 8,
          marginBottom: 12,
        }}
      />

      {filteredGuilds.map((guild) => {
        const isOwner = guild.ownerId === currentUserId;
        const isStaying = isOwner || Boolean(keptServers[guild.id]);

        return (
          <View
            key={guild.id}
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingVertical: 12,
              borderBottomWidth: 1,
              borderBottomColor: '#2b2d31',
            }}
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: '#fff', fontSize: 15 }} numberOfLines={1}>
                {guild.name}
              </Text>
              <Text style={{ color: isOwner ? '#f0b232' : isStaying ? '#23a55a' : '#f23f43', fontSize: 12 }}>
                {isOwner ? 'Owner (Kept)' : isStaying ? 'Staying' : 'Will Leave'}
              </Text>
            </View>
            <Switch
              disabled={isOwner || running}
              value={isStaying}
              onValueChange={() => toggleServer(guild.id)}
            />
          </View>
        );
      })}
    </ScrollView>
  );
}

export default definePlugin({
  start() {},
  stop() {},
  settings: SettingsPanel,
});
