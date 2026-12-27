package dev.ottlib.core.presentation

import android.content.Context
import dev.ottlib.core.data.current
import dev.ottlib.core.presentation.catalog.CatalogSession
import dev.ottlib.core.data.AuthTokenStore
import dev.ottlib.core.data.ConnectionManager
import dev.ottlib.core.data.DeviceIdentity
import dev.ottlib.core.data.HiddenTitleStore
import dev.ottlib.core.data.PictureModeStore
import dev.ottlib.core.data.PlaybackPreferences
import dev.ottlib.core.data.ProfileAccess
import dev.ottlib.core.data.ProfileSession
import dev.ottlib.core.data.ProfileSessionStore
import dev.ottlib.core.data.RecentSearchScope
import dev.ottlib.core.data.RecentSearchStore
import dev.ottlib.core.data.ServerAccess
import dev.ottlib.core.data.ServerStore
import dev.ottlib.core.data.TrackChoiceStore
import dev.ottlib.core.data.UpdatePreferences
import dev.ottlib.core.discovery.ServerDiscovery
import dev.ottlib.core.network.AuthTokenInterceptor
import dev.ottlib.core.network.DeviceIdInterceptor
import dev.ottlib.core.network.OttlibApi
import dev.ottlib.core.network.ProfileSessionInterceptor
import dev.ottlib.core.network.WatchViewer
import dev.ottlib.core.presentation.ask.AskRuns
import dev.ottlib.core.player.OttlibPlayerFactory
import dev.ottlib.core.presentation.sync.LibrarySync
import dev.ottlib.core.presentation.find.FindLauncher
import dev.ottlib.core.presentation.metadata.MetadataRefresh
import dev.ottlib.core.presentation.player.AutoPlayStreak
import dev.ottlib.core.presentation.player.PlaybackSequence
import dev.ottlib.core.presentation.player.PlaybackProgressPublisher
import dev.ottlib.core.presentation.update.AppUpdates
import dev.ottlib.core.presentation.update.InstalledApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/**
 * Manual dependency wiring shared by the TV and phone apps. Each app supplies what differs between form factors
 * ([continueWatching], and [InstalledApp] for self-updates).
 */
class AppContainer(
    context: Context,
    val continueWatching: ContinueWatchingPublisher,
    installedApp: InstalledApp,
    private val groupedBrowse: Boolean,
    private val bufferTargetBytes: Int? = null,
) {
    /** Outlives screens: used for work that must finish after a screen closes (final progress save). */
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    val wake = dev.ottlib.core.data.WakeTarget(context)
    val deviceIdentity = DeviceIdentity(context)
    val pictureModes = PictureModeStore(context)
    val trackChoices = TrackChoiceStore(context)
    val recentSearches = RecentSearchStore(context)
    val authTokens = AuthTokenStore(context)
    val profileTokens = ProfileSessionStore(context)

    private val permissionRevision = MutableStateFlow(0L)
    fun refreshMaintenance() { permissionRevision.update { it + 1 } }
    val canMaintain = MutableStateFlow(false)
    /** A profile clearing Ask history also retires its in-memory conversation under a child screen. */
    internal val askResets = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 4)
    internal val askRuns = AskRuns()

    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            chain.proceed(chain.request()).also { response ->
                val path = response.request.url.encodedPath
                if (response.code == 403 && !path.startsWith("/api/ask/") &&
                    path !in setOf("/api/maintenance/status", "/api/capabilities")) {
                    canMaintain.value = false
                    refreshMaintenance()
                }
            }
        }
        .addInterceptor(DeviceIdInterceptor { deviceIdentity.deviceIdBlocking() })
        .addInterceptor(AuthTokenInterceptor { authTokens.tokenBlocking(it) })
        .addInterceptor(ProfileSessionInterceptor({ profileTokens.tokenBlocking(it) }, { url, sent -> profileSession.onRequired(url, sent) }))
        .build()

    val api: OttlibApi = OttlibApi(httpClient, profileTokens::tokenBlocking) { connection.activeServer.value }
    val progressPublisher = PlaybackProgressPublisher(api, continueWatching, permitted = { viewer ->
        viewer == negotiated.value && catalogSession.value?.protectedMedia != true
    }) { viewer ->
        catalogSession.value?.takeIf { it.viewer == viewer }?.launchKey
    }
    val connection = ConnectionManager(ServerStore(context), authTokens, ServerAccess(api::serverInfo, api::authStatus, api::login))

    /**
     * Which profile the active server is used as. Hosts call [ProfileSession.resolve] after connecting (ConnectViewModel
     * does) and route to the picker on [dev.ottlib.core.data.ProfileState.NeedsPick]. A profile change clears Watch Next.
     */
    val profileSession = ProfileSession(
        profileTokens,
        ProfileAccess(api::profiles, api::selectProfile, deselect = {
            api.watchViewer()?.let { askRuns.beforeDeselect(it) }
            api.deselectProfile()
        }, me = api::profileMe),
        { connection.activeServer.value },
        { withContext(Dispatchers.IO) { progressPublisher.clear() } },
    )

    val summaries = dev.ottlib.core.data.SummaryCache(context)
    val catalogSession = MutableStateFlow<CatalogSession?>(null)
    val negotiated = MutableStateFlow<WatchViewer?>(null)
    private fun hiddenScope(): String? {
        val viewer = negotiated.value ?: return null
        if (viewer != api.watchViewer()) return null
        val session = catalogSession.value ?: return HiddenTitleStore.legacy(ProfileSessionStore.origin(viewer.origin))
        return session.hiddenScope.takeIf { session.viewer == viewer }
    }

    val hiddenScopes = combine(negotiated, catalogSession, connection.activeServer) { _, _, _ -> hiddenScope() }
        .distinctUntilChanged()
    val hiddenTitles = HiddenTitleStore(context, hiddenScopes, ::hiddenScope)

    val checkingPolicy = MutableStateFlow(false)
    fun concealProtectedScreens() {
        if (catalogSession.value?.protectedMedia == true) checkingPolicy.value = true
    }

    val playbackAccess = combine(negotiated, catalogSession) { viewer, session ->
        if (viewer == null || viewer != api.watchViewer()) null
        else viewer to session?.scope
    }.distinctUntilChanged()

    fun mayHandoff(viewer: WatchViewer): Boolean =
        viewer == api.watchViewer() && viewer == negotiated.value && !checkingPolicy.value &&
            catalogSession.value?.protectedMedia != true

    private fun playbackOwner(): dev.ottlib.core.presentation.player.PlaybackOwner? {
        val viewer = api.watchViewer() ?: return null
        val scope = RecentSearchScope.of(viewer.origin, profileSession.state.value) ?: return null
        if (negotiated.value != viewer) return null
        val identity = catalogSession.value?.takeIf { it.viewer == viewer }?.viewerScope
        return dev.ottlib.core.presentation.player.PlaybackOwner(viewer, identity ?: "${viewer.origin.scheme}://$scope")
    }
    val playbackPreferences = PlaybackPreferences(context) { playbackOwner()?.scope }
    val recovery = dev.ottlib.core.presentation.player.PlaybackRecovery(
        api, dev.ottlib.core.data.PendingPlaybackStore(context), appScope, ::playbackOwner,
        resolveOwner = { expected ->
            if (expected == api.watchViewer() && negotiated.value != expected) {
                refreshMaintenance()
                kotlinx.coroutines.withTimeoutOrNull(8_000L) { negotiated.first { it == expected } }
            }
            playbackOwner()?.takeIf { it.viewer == expected }
        },
    ) { owner, event, saved ->
        val viewer = owner.viewer
        if (owner == playbackOwner()) {
            val publisher = progressPublisher.replay(viewer, event.movieId)
            if (event.complete) {
                val target = if (catalogSession.value?.capabilities?.supports("queue") == true)
                    runCatching {
                        api.catalog.next(viewer, event.movieId, dev.ottlib.core.model.QueueContext("resume"), event.order.generation)
                    }.getOrNull()?.takeUnless { it.requiresConfirmation || it.gap }?.target?.id
                else null
                progressPublisher.completion(publisher, target)
            } else saved.progress?.let {
                val movie = api.movie(event.movieId, viewer)
                if (owner == playbackOwner()) progressPublisher.progress(publisher, movie, event.update.durationMs, it)
            }
        }
    }

    val activeViewer: Flow<WatchViewer?> = combine(connection.activeServer, profileSession.state) { _, _ -> api.watchViewer() }
        .distinctUntilChanged()

    /** Recent searches are kept per server address and profile; follows both. Null while no server is active. */
    val recentSearchScope: Flow<String?> = combine(connection.activeServer, profileSession.state) { server, profile -> RecentSearchScope.of(server, profile) }
        .distinctUntilChanged()

    init {
        appScope.launch {
            combine(connection.activeServer, profileSession.state, permissionRevision) { server, state, _ ->
                if (RecentSearchScope.of(server, state) == null) null else api.watchViewer()
            }.collectLatest { viewer ->
                if (viewer != negotiated.value || viewer == null) {
                    negotiated.value = null
                    catalogSession.value = null
                }
                if (viewer == null) return@collectLatest
                val capabilities = try { api.catalog.capabilities(viewer) }
                catch (error: kotlinx.coroutines.CancellationException) { throw error }
                catch (error: dev.ottlib.core.network.ApiException) {
                    if (error.statusCode != 404 || catalogSession.value?.protectedMedia == true ||
                        runCatching { profileTokens.wasProtected(viewer.origin) }.getOrDefault(true)) {
                        negotiated.value = null
                        catalogSession.value = null
                        progressPublisher.clear()
                        return@collectLatest
                    }
                    null
                } catch (_: Exception) {
                    if (catalogSession.value?.protectedMedia == true) {
                        negotiated.value = null
                        catalogSession.value = null
                    }
                    return@collectLatest
                }
                if (viewer != api.watchViewer()) return@collectLatest
                val profile = profileSession.state.value.current
                if (capabilities != null && (profile == null || capabilities.profileId != profile.id)) {
                    negotiated.value = null
                    catalogSession.value = null
                    progressPublisher.clear()
                    return@collectLatest
                }
                val session = capabilities?.let { CatalogSession(viewer, it, profile?.hasPin == false &&
                    connection.serverInfo.value?.authRequired == false &&
                    it.features.keys.none { feature -> feature in setOf("accessPin", "protectedMedia", "restricted") }, groupedBrowse) }
                if (session != null && profile != null && session.viewerScope != catalogSession.value?.viewerScope) {
                    val old = "${ProfileSessionStore.origin(viewer.origin)}/${profile.id}"
                    try { trackChoices.adoptScope(old, session.viewerScope) }
                    catch (error: kotlinx.coroutines.CancellationException) { throw error }
                    catch (_: java.io.IOException) { /* Retry migration at next connection. */ }
                }
                if (viewer != api.watchViewer() || profile != profileSession.state.value.current) return@collectLatest
                if (session != null) {
                    try {
                        profileTokens.verifiedPolicy(viewer.origin, session.capabilities.installationId, session.protectedMedia)
                    } catch (e: kotlinx.coroutines.CancellationException) { throw e }
                    catch (_: Exception) {
                        negotiated.value = null
                        catalogSession.value = null
                        return@collectLatest
                    }
                }
                if (viewer != api.watchViewer()) return@collectLatest
                catalogSession.value = session
                if (session?.protectedMedia == true) progressPublisher.clear()
                negotiated.value = viewer
                checkingPolicy.value = false
            }
        }
        // A 403 refreshes capabilities. Only a change of playback owner starts a reconnect loop.
        appScope.launch {
            combine(negotiated, catalogSession) { _, _ -> playbackOwner() }
                .distinctUntilChanged()
                .collectLatest { recovery.reconnect() }
        }
        appScope.launch {
            combine(activeViewer, permissionRevision) { viewer, revision -> viewer to revision }
                .collectLatest { (viewer, revision) ->
                    canMaintain.value = false
                    if (viewer != null) {
                        val allowed = try { api.maintenanceStatus(viewer).canMaintain }
                        catch (error: kotlinx.coroutines.CancellationException) { throw error }
                        catch (_: Exception) { false }
                        canMaintain.value = allowed && viewer == api.watchViewer() && revision == permissionRevision.value
                    }
                }
        }
    }

    val playbackSequence = PlaybackSequence(api) { viewer ->
        catalogSession.value?.takeIf { it.viewer == viewer }?.capabilities?.supports("queue") == true
    }
    val autoPlayStreak = AutoPlayStreak()
    val discovery = ServerDiscovery(context)
    private val application = context.applicationContext
    fun playerFactory(viewer: WatchViewer?) = OttlibPlayerFactory(application, mediaClient(viewer), bufferTargetBytes)

    val imageCalls: okhttp3.Call.Factory = object : okhttp3.Call.Factory {
        override fun newCall(request: okhttp3.Request): okhttp3.Call =
            mediaClient(api.watchViewer()).newCall(request)
    }

    fun mediaClient(viewer: WatchViewer?) = httpClient.newBuilder()
        .followRedirects(false)
        .apply {
            interceptors().add(0, okhttp3.Interceptor { chain ->
                val url = chain.request().url
                if (viewer == null || viewer != api.watchViewer() || url.scheme != viewer.origin.scheme ||
                    url.host != viewer.origin.host || url.port != viewer.origin.port) throw java.io.IOException("Viewer changed")
                chain.proceed(chain.request().newBuilder().tag(WatchViewer::class.java, viewer).build())
            })
        }
        .build()
    val librarySync = LibrarySync(appScope, api::startScan, api::scanStatus)
    val findLauncher = FindLauncher(appScope, connection.serverInfo, api::findHandoff)
    val metadataRefresh = MetadataRefresh(appScope, api::refreshMetadata, api::metadataRefreshStatus, api::metadataUpdated, { api.resolve("/") })

    /** Talks to GitHub, not the Ottlib server, so it shares the connection pool but not the device-id or auth headers. */
    private val githubClient: OkHttpClient = httpClient.newBuilder().apply { interceptors().clear() }.readTimeout(60, TimeUnit.SECONDS).build()
    val updates = AppUpdates(context, appScope, githubClient, installedApp, UpdatePreferences(context))
}
