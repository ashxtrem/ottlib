package dev.ottlib.core.model

import kotlinx.serialization.Serializable

@Serializable
data class MaintenanceStatus(val localOnly: Boolean, val canMaintain: Boolean)

@Serializable
data class DuplicateComparison(val movies: List<Movie>, val deletableIds: List<Long>)

@Serializable
data class DeleteCopyResponse(val survivorId: Long)
