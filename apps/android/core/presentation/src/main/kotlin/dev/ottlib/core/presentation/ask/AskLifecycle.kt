package dev.ottlib.core.presentation.ask

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.lifecycle.compose.LifecycleResumeEffect

/** A finished run can wait behind details or playback. Only announce it in a resumed Ask entry. */
@Composable
fun AskLifecycle(vm: AskViewModel, announce: (String) -> Unit) {
    val message by rememberUpdatedState(vm.visible.summary())
    val onComplete by rememberUpdatedState(announce)
    val fallback by rememberUpdatedState(vm.fallback?.message())
    LifecycleResumeEffect(vm) {
        if (vm.status != null) vm.refresh()
        onPauseOrDispose { }
    }
    LifecycleResumeEffect(vm, vm.fallback) {
        if (!vm.invalid) fallback?.let {
            onComplete(it)
            vm.acknowledgeFallback()
        }
        onPauseOrDispose { }
    }
    LifecycleResumeEffect(vm, vm.completion) {
        if (vm.completion && !vm.invalid) {
            onComplete(message)
            vm.acknowledge()
        }
        onPauseOrDispose { }
    }
}
