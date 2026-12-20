package dev.ottlib.tv

import android.os.Build

internal object ProjectorPlayback {
    // The GP520 (GP01 firmware) runs its app cleaner even while Picture settings
    // are open. Leave headroom for those settings and the remote's Quick Panel
    // from the start of playback, before the user switches into 3D.
    val isGp520 get() = Build.MODEL == "BenQGP01"
    val bufferTargetBytes get() = if (isGp520) 32 * 1024 * 1024 else null
    const val MODE_SETTING = "tv_picture_advance_video_3d_mode"
}
