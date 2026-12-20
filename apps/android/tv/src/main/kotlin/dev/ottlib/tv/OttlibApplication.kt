package dev.ottlib.tv

import android.app.Application
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.allowRgb565
import coil3.request.crossfade
import dev.ottlib.core.presentation.AppContainer
import dev.ottlib.core.presentation.AppContainerOwner
import dev.ottlib.core.presentation.update.InstalledApp
import dev.ottlib.tv.watchnext.WatchNextPublisher

class OttlibApplication : Application(), AppContainerOwner, SingletonImageLoader.Factory {
    override lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(
            this,
            groupedBrowse = BuildConfig.GROUPED_BROWSE,
            continueWatching = WatchNextPublisher(this),
            installedApp = InstalledApp(BuildConfig.VERSION_CODE, BuildConfig.VERSION_NAME, apkPrefix = "ottlib-tv-"),
            bufferTargetBytes = ProjectorPlayback.bufferTargetBytes,
        )
    }

    /** Posters and backdrops are served by the Ottlib server over the same client (and device header). */
    override fun newImageLoader(context: PlatformContext): ImageLoader = ImageLoader.Builder(context)
        .components {
            add(coil3.intercept.Interceptor { chain ->
                val bound = container.catalogSession.value
                val request = if (bound?.cacheAllowed == true && !bound.protectedMedia && bound.viewer == container.api.watchViewer()) {
                    chain.request.newBuilder()
                        .memoryCacheKey("${bound.launchKey}:${chain.request.data}")
                        .diskCacheKey("${bound.launchKey}:${chain.request.data}")
                        .build()
                } else chain.request.newBuilder()
                    .memoryCachePolicy(coil3.request.CachePolicy.DISABLED)
                    .diskCachePolicy(coil3.request.CachePolicy.DISABLED)
                    .build()
                chain.withRequest(request).proceed()
            })
            add(OkHttpNetworkFetcherFactory(callFactory = { container.imageCalls }))
        }
        .crossfade(true)
        // Posters are opaque JPEGs: 16-bit bitmaps halve decode memory and upload time on low-end TV chips.
        .allowRgb565(true)
        .build()
}
