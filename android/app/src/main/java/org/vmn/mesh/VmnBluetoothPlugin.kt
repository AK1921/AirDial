package org.vmn.mesh

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothClass
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothServerSocket
import android.bluetooth.BluetoothSocket
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.nio.charset.StandardCharsets
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Native Android Universal Bluetooth Plugin:
 * - BLE Scanning & Advertising (without modifying system Bluetooth name)
 * - BLE GATT Server & Client (cross-compatible with Web Bluetooth)
 * - Bluetooth Classic Discovery, OS Pairing (createBond), and RFCOMM/SPP
 * - Real-time events for discovery, connection state, consent, and encrypted frames
 */
@CapacitorPlugin(
    name = "VmnBluetooth",
    permissions = [
        Permission(
            alias = "bluetoothScan",
            strings = [Manifest.permission.BLUETOOTH_SCAN]
        ),
        Permission(
            alias = "bluetoothConnect",
            strings = [Manifest.permission.BLUETOOTH_CONNECT]
        ),
        Permission(
            alias = "bluetoothAdvertise",
            strings = [Manifest.permission.BLUETOOTH_ADVERTISE]
        ),
        Permission(
            alias = "location",
            strings = [Manifest.permission.ACCESS_FINE_LOCATION]
        )
    ]
)
class VmnBluetoothPlugin : Plugin() {

    companion object {
        val VMN_SERVICE_UUID: UUID = UUID.fromString("8a4d2c10-6b1a-4b88-9c33-112233445566")
        val VMN_CHAR_HANDSHAKE_UUID: UUID = UUID.fromString("8a4d2c11-6b1a-4b88-9c33-112233445566")
        val VMN_CHAR_TX_UUID: UUID = UUID.fromString("8a4d2c12-6b1a-4b88-9c33-112233445566")
        val VMN_CHAR_RX_UUID: UUID = UUID.fromString("8a4d2c13-6b1a-4b88-9c33-112233445566")
        val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        val VMN_SERVICE_DATA_UUID: ParcelUuid = ParcelUuid.fromString("00002c10-0000-1000-8000-00805f9b34fb")
    }

    data class DiscoveredPeerRecord(
        val id: String,
        var name: String,
        var vmnUsername: String? = null,
        var deviceType: String = "Unknown",
        var rssi: Int? = null,
        var paired: Boolean = false,
        var connected: Boolean = false,
        var transportMode: String = "ble",
        var ephemeralId: String? = null,
        var lastSeenMs: Long = System.currentTimeMillis()
    ) {
        fun toJSObject(): JSObject {
            val obj = JSObject()
            obj.put("id", id)
            obj.put("name", name)
            if (vmnUsername != null) obj.put("vmnUsername", vmnUsername)
            if (ephemeralId != null) obj.put("ephemeralId", ephemeralId)
            obj.put("deviceType", deviceType)
            if (rssi != null) obj.put("rssi", rssi)
            obj.put("paired", paired)
            obj.put("connected", connected)
            obj.put("transport", "bluetooth")
            obj.put("transportMode", transportMode)
            obj.put("lastSeen", lastSeenMs)
            return obj
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val discoveredPeers = ConcurrentHashMap<String, DiscoveredPeerRecord>()
    private val rfcommSockets = ConcurrentHashMap<String, BluetoothSocket>()
    private val gattClients = ConcurrentHashMap<String, BluetoothGatt>()
    private val gattClientMtu = ConcurrentHashMap<String, Int>()
    private val gattServerDevices = ConcurrentHashMap<String, BluetoothDevice>()
    private val pendingApprovals = ConcurrentHashMap<String, Boolean>()
    private val rxBuffers = ConcurrentHashMap<String, StringBuilder>()

    private var gattServer: BluetoothGattServer? = null
    private var rxCharacteristic: BluetoothGattCharacteristic? = null
    private var localHandshakePayload: String = "{}"
    private var advertiser: BluetoothLeAdvertiser? = null
    private var advertiseCallback: AdvertiseCallback? = null
    private var isAdvertising = false

    private var bleScanner: BluetoothLeScanner? = null
    private var bleScanCallback: ScanCallback? = null
    private var isScanning = false

    private var rfcommServerSocket: BluetoothServerSocket? = null
    private var rfcommServerRunning = false

    private var discoveryReceiverRegistered = false
    private var bondReceiverRegistered = false
    private var pendingBondCall: PluginCall? = null
    private var pendingBondAddress: String? = null

    private fun bluetoothManager(): BluetoothManager? =
        context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager

    private fun adapter(): BluetoothAdapter? = bluetoothManager()?.adapter

    private fun hasAllBtPermissions(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED &&
                ContextCompat.checkSelfPermission(context, Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED
        } else {
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        }
    }

    private fun classifyDevice(device: BluetoothDevice): String {
        return try {
            val major = device.bluetoothClass?.majorDeviceClass
            when (major) {
                BluetoothClass.Device.Major.COMPUTER -> "Laptop / Desktop"
                BluetoothClass.Device.Major.PHONE -> "Android / Phone"
                BluetoothClass.Device.Major.AUDIO_VIDEO -> "Audio / Media"
                BluetoothClass.Device.Major.WEARABLE -> "Wearable"
                BluetoothClass.Device.Major.PERIPHERAL -> "Peripheral"
                else -> "Bluetooth Device"
            }
        } catch (_: SecurityException) {
            "Bluetooth Device"
        }
    }

    @SuppressLint("MissingPermission")
    private fun safeDeviceName(device: BluetoothDevice): String {
        return try {
            val n = device.name
            if (!n.isNullOrBlank()) n else "Unknown device (${device.address.takeLast(5)})"
        } catch (_: SecurityException) {
            "Unknown device"
        }
    }

    @SuppressLint("MissingPermission")
    private fun safeBondState(device: BluetoothDevice): Boolean {
        return try {
            device.bondState == BluetoothDevice.BOND_BONDED
        } catch (_: SecurityException) {
            false
        }
    }

    @PluginMethod
    fun checkAvailability(call: PluginCall) {
        val bt = adapter()
        val ret = JSObject()
        if (bt == null) {
            ret.put("supported", false)
            ret.put("enabled", false)
            ret.put("canAdvertise", false)
            ret.put("permissionsGranted", false)
            ret.put("reason", "Device has no Bluetooth hardware")
        } else {
            val permOk = hasAllBtPermissions()
            val canAdv = bt.isEnabled && bt.bluetoothLeAdvertiser != null
            val adapterName = try {
                if (permOk) bt.name ?: "Android Device" else "Android Device"
            } catch (_: SecurityException) {
                "Android Device"
            }
            ret.put("supported", true)
            ret.put("enabled", bt.isEnabled)
            ret.put("canAdvertise", canAdv)
            ret.put("permissionsGranted", permOk)
            ret.put("adapterName", adapterName)
            ret.put("advertising", isAdvertising)
            if (!bt.isEnabled) {
                ret.put("reason", "Bluetooth is turned off. Enable Bluetooth in Android settings.")
            } else if (!permOk) {
                ret.put("reason", "Bluetooth permissions are required to scan and advertise.")
            }
        }
        call.resolve(ret)
    }

    @PluginMethod
    fun requestBluetoothPermissions(call: PluginCall) {
        if (hasAllBtPermissions()) {
            val ret = JSObject()
            ret.put("granted", true)
            call.resolve(ret)
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            requestPermissionForAliases(
                arrayOf("bluetoothScan", "bluetoothConnect", "bluetoothAdvertise"),
                call,
                "permissionsCallback"
            )
        } else {
            requestPermissionForAliases(arrayOf("location"), call, "permissionsCallback")
        }
    }

    @PermissionCallback
    private fun permissionsCallback(call: PluginCall) {
        val granted = hasAllBtPermissions()
        val ret = JSObject()
        ret.put("granted", granted)
        if (!granted) {
            ret.put("reason", "Bluetooth permissions were denied by the user.")
        }
        call.resolve(ret)
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun startDiscovery(call: PluginCall) {
        val bt = adapter()
        if (bt == null || !bt.isEnabled) {
            call.reject("Bluetooth is unavailable or disabled")
            return
        }
        if (!hasAllBtPermissions()) {
            call.reject("Bluetooth permissions not granted. Please grant Nearby Devices permission.")
            return
        }

        val durationMs = call.getInt("durationMs") ?: 8000

        // 1. Seed with bonded (paired) devices
        bt.bondedDevices?.forEach { dev ->
            val rec = upsertPeer(
                device = dev,
                rssi = null,
                vmnUsername = null,
                transportMode = "classic"
            )
            notifyListeners("peerFound", rec.toJSObject())
        }

        // 2. Start BLE Scanner for nearby BLE devices & VMN advertisements
        startBleScan(bt)

        // 3. Start Bluetooth Classic Discovery for laptops & nearby Classic devices
        registerDiscoveryReceiver()
        if (bt.isDiscovering) {
            bt.cancelDiscovery()
        }
        bt.startDiscovery()
        isScanning = true

        // Stop scan after durationMs and resolve with deduplicated peers (expiring stale >30s)
        mainHandler.postDelayed({
            stopInternalScans(bt)
            pruneStalePeers()
            val arr = JSArray()
            discoveredPeers.values.forEach { arr.put(it.toJSObject()) }
            val ret = JSObject()
            ret.put("peers", arr)
            notifyListeners("discoveryFinished", ret)
            notifyListeners("nearbyPeers", ret)
            call.resolve(ret)
        }, durationMs.toLong())
    }

    private fun pruneStalePeers() {
        val now = System.currentTimeMillis()
        val iter = discoveredPeers.entries.iterator()
        while (iter.hasNext()) {
            val entry = iter.next()
            if (!entry.value.connected && (now - entry.value.lastSeenMs) > 30_000L) {
                iter.remove()
            }
        }
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun stopDiscovery(call: PluginCall) {
        val bt = adapter()
        if (bt != null) {
            stopInternalScans(bt)
        }
        val ret = JSObject()
        ret.put("stopped", true)
        call.resolve(ret)
    }

    @SuppressLint("MissingPermission")
    private fun startBleScan(bt: BluetoothAdapter) {
        val scanner = bt.bluetoothLeScanner ?: return
        bleScanner = scanner
        stopBleScanOnly()

        val callback = object : ScanCallback() {
            override fun onScanResult(callbackType: Int, result: ScanResult) {
                val dev = result.device ?: return
                val serviceData = result.scanRecord?.getServiceData(VMN_SERVICE_DATA_UUID)
                val advertisedTag = if (serviceData != null && serviceData.isNotEmpty()) {
                    String(serviceData, StandardCharsets.UTF_8).trim().ifEmpty { null }
                } else {
                    null
                }
                val scanName = result.scanRecord?.deviceName?.trim()?.ifEmpty { null }
                val rec = upsertPeer(
                    device = dev,
                    rssi = result.rssi,
                    vmnUsername = advertisedTag,
                    transportMode = "ble",
                    ephemeralId = advertisedTag,
                    fallbackName = scanName
                )
                notifyListeners("peerFound", rec.toJSObject())
            }

            override fun onScanFailed(errorCode: Int) {
                val err = JSObject()
                err.put("code", errorCode)
                err.put("message", "BLE scan failed with code $errorCode")
                notifyListeners("bluetoothError", err)
            }
        }
        bleScanCallback = callback
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        scanner.startScan(null, settings, callback)
    }

    @SuppressLint("MissingPermission")
    private fun stopBleScanOnly() {
        val cb = bleScanCallback ?: return
        try {
            bleScanner?.stopScan(cb)
        } catch (_: Exception) {
        }
        bleScanCallback = null
    }

    @SuppressLint("MissingPermission")
    private fun stopInternalScans(bt: BluetoothAdapter) {
        isScanning = false
        stopBleScanOnly()
        try {
            if (bt.isDiscovering) {
                bt.cancelDiscovery()
            }
        } catch (_: Exception) {
        }
    }

    private fun upsertPeer(
        device: BluetoothDevice,
        rssi: Int?,
        vmnUsername: String?,
        transportMode: String,
        ephemeralId: String? = null,
        fallbackName: String? = null
    ): DiscoveredPeerRecord {
        val addr = device.address
        val existing = discoveredPeers[addr]
        val rawName = safeDeviceName(device)
        val name = if (rawName.startsWith("Unknown device") && !fallbackName.isNullOrBlank()) {
            fallbackName
        } else {
            rawName
        }
        val paired = safeBondState(device)
        val connected = rfcommSockets.containsKey(addr) ||
            gattClients.containsKey(addr) ||
            gattServerDevices.containsKey(addr)
        val devType = classifyDevice(device)
        val now = System.currentTimeMillis()

        if (existing != null) {
            if (!name.startsWith("Unknown device")) existing.name = name
            if (!vmnUsername.isNullOrBlank()) existing.vmnUsername = vmnUsername
            if (!ephemeralId.isNullOrBlank()) existing.ephemeralId = ephemeralId
            if (rssi != null) existing.rssi = rssi
            existing.paired = paired
            existing.connected = connected
            existing.lastSeenMs = now
            if (ephemeralId != null || vmnUsername != null) existing.transportMode = "ble"
            return existing
        }

        val rec = DiscoveredPeerRecord(
            id = addr,
            name = name,
            vmnUsername = vmnUsername,
            deviceType = devType,
            rssi = rssi,
            paired = paired,
            connected = connected,
            transportMode = transportMode,
            ephemeralId = ephemeralId,
            lastSeenMs = now
        )
        discoveredPeers[addr] = rec
        return rec
    }

    private val discoveryReceiver = object : BroadcastReceiver() {
        @SuppressLint("MissingPermission")
        override fun onReceive(ctx: Context?, intent: Intent?) {
            when (intent?.action) {
                BluetoothDevice.ACTION_FOUND -> {
                    val device: BluetoothDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
                    } else {
                        @Suppress("DEPRECATION")
                        intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
                    }
                    if (device != null) {
                        val rssiVal = intent.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE)
                        val rssi = if (rssiVal != Short.MIN_VALUE) rssiVal.toInt() else null
                        val rec = upsertPeer(device, rssi, null, "classic")
                        notifyListeners("peerFound", rec.toJSObject())
                    }
                }
            }
        }
    }

    private val bondReceiver = object : BroadcastReceiver() {
        @SuppressLint("MissingPermission")
        override fun onReceive(ctx: Context?, intent: Intent?) {
            if (intent?.action != BluetoothDevice.ACTION_BOND_STATE_CHANGED) return
            val device: BluetoothDevice? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE, BluetoothDevice::class.java)
            } else {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(BluetoothDevice.EXTRA_DEVICE)
            }
            if (device == null) return
            val state = intent.getIntExtra(BluetoothDevice.EXTRA_BOND_STATE, BluetoothDevice.BOND_NONE)
            discoveredPeers[device.address]?.paired = (state == BluetoothDevice.BOND_BONDED)

            if (device.address == pendingBondAddress && state != BluetoothDevice.BOND_BONDING) {
                val call = pendingBondCall
                pendingBondCall = null
                pendingBondAddress = null
                val ret = JSObject()
                ret.put("paired", state == BluetoothDevice.BOND_BONDED)
                ret.put("address", device.address)
                call?.resolve(ret)
            }
        }
    }

    private fun registerDiscoveryReceiver() {
        if (discoveryReceiverRegistered) return
        val filter = IntentFilter(BluetoothDevice.ACTION_FOUND)
        ContextCompat.registerReceiver(context, discoveryReceiver, filter, ContextCompat.RECEIVER_EXPORTED)
        discoveryReceiverRegistered = true
    }

    private fun registerBondReceiver() {
        if (bondReceiverRegistered) return
        val filter = IntentFilter(BluetoothDevice.ACTION_BOND_STATE_CHANGED)
        ContextCompat.registerReceiver(context, bondReceiver, filter, ContextCompat.RECEIVER_EXPORTED)
        bondReceiverRegistered = true
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun startAdvertising(call: PluginCall) {
        val bt = adapter()
        if (bt == null || !bt.isEnabled) {
            call.reject("Bluetooth is unavailable or disabled")
            return
        }
        if (!hasAllBtPermissions()) {
            call.reject("Bluetooth permissions not granted")
            return
        }

        val ephemeralId = call.getString("ephemeralId") ?: call.getString("username") ?: ""
        val displayLabel = call.getString("displayLabel")?.trim()?.ifEmpty { null }
        localHandshakePayload = call.getString("handshakePayload") ?: "{}"

        // Start GATT Server + RFCOMM Server + Foreground Service
        VmnNearbyService.start(context)
        setupGattServer()
        startRfcommServer()

        val adv = bt.bluetoothLeAdvertiser
        if (adv == null) {
            call.reject("BLE Peripheral advertising is not supported by this hardware")
            return
        }
        advertiser = adv
        stopBleAdvertisingOnly()

        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
            .setConnectable(true)
            .setTimeout(0)
            .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
            .build()

        // Primary advertisement: Service UUID only (fits 31-byte limit reliably)
        val advData = AdvertiseData.Builder()
            .setIncludeDeviceName(false)
            .addServiceUuid(ParcelUuid(VMN_SERVICE_UUID))
            .build()

        // Scan response: Device name + opt-in display label or rotating 15-min ephemeral ID
        val scanRespBuilder = AdvertiseData.Builder()
            .setIncludeDeviceName(true)
        val advertisedId = displayLabel ?: ephemeralId
        if (advertisedId.isNotBlank()) {
            val tagBytes = advertisedId.take(12).toByteArray(StandardCharsets.UTF_8)
            scanRespBuilder.addServiceData(VMN_SERVICE_DATA_UUID, tagBytes)
        }
        val scanResponse = scanRespBuilder.build()

        val cb = object : AdvertiseCallback() {
            override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {
                isAdvertising = true
                val ret = JSObject()
                ret.put("advertising", true)
                ret.put("ephemeralId", ephemeralId)
                notifyListeners("advertisingStateChanged", ret)
                call.resolve(ret)
            }

            override fun onStartFailure(errorCode: Int) {
                isAdvertising = false
                call.reject("BLE advertising failed (code $errorCode)")
            }
        }
        advertiseCallback = cb
        adv.startAdvertising(settings, advData, scanResponse, cb)
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun stopAdvertising(call: PluginCall) {
        stopBleAdvertisingOnly()
        stopRfcommServer()
        VmnNearbyService.stop(context)
        val ret = JSObject()
        ret.put("advertising", false)
        notifyListeners("advertisingStateChanged", ret)
        call.resolve(ret)
    }

    @PluginMethod
    fun updateHandshakePayload(call: PluginCall) {
        localHandshakePayload = call.getString("handshakePayload") ?: "{}"
        call.resolve(JSObject().put("updated", true))
    }

    @SuppressLint("MissingPermission")
    private fun stopBleAdvertisingOnly() {
        val cb = advertiseCallback ?: return
        try {
            advertiser?.stopAdvertising(cb)
        } catch (_: Exception) {
        }
        advertiseCallback = null
        isAdvertising = false
    }

    @SuppressLint("MissingPermission")
    private fun setupGattServer() {
        if (gattServer != null) return
        val bm = bluetoothManager() ?: return

        val serverCallback = object : BluetoothGattServerCallback() {
            override fun onConnectionStateChange(device: BluetoothDevice, status: Int, newState: Int) {
                val addr = device.address
                if (newState == BluetoothProfile.STATE_CONNECTED) {
                    gattServerDevices[addr] = device
                    val rec = upsertPeer(device, null, null, "ble")
                    rec.connected = true
                    val ev = JSObject()
                    ev.put("address", addr)
                    ev.put("name", rec.name)
                    ev.put("connected", true)
                    ev.put("role", "server")
                    notifyListeners("connectionStateChanged", ev)
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    gattServerDevices.remove(addr)
                    pendingApprovals.remove(addr)
                    discoveredPeers[addr]?.connected = false
                    val ev = JSObject()
                    ev.put("address", addr)
                    ev.put("connected", false)
                    ev.put("reason", "GATT peer disconnected")
                    notifyListeners("peerDisconnected", ev)
                }
            }

            override fun onCharacteristicReadRequest(
                device: BluetoothDevice,
                requestId: Int,
                offset: Int,
                characteristic: BluetoothGattCharacteristic
            ) {
                if (characteristic.uuid == VMN_CHAR_HANDSHAKE_UUID) {
                    val bytes = localHandshakePayload.toByteArray(StandardCharsets.UTF_8)
                    val slice = if (offset < bytes.size) bytes.copyOfRange(offset, bytes.size) else ByteArray(0)
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, slice)
                } else {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_FAILURE, 0, null)
                }
            }

            override fun onCharacteristicWriteRequest(
                device: BluetoothDevice,
                requestId: Int,
                characteristic: BluetoothGattCharacteristic,
                preparedWrite: Boolean,
                responseNeeded: Boolean,
                offset: Int,
                value: ByteArray?
            ) {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
                }
                val chunk = value?.toString(StandardCharsets.UTF_8) ?: return
                handleIncomingChunk(device.address, characteristic.uuid, chunk)
            }

            override fun onDescriptorWriteRequest(
                device: BluetoothDevice,
                requestId: Int,
                descriptor: BluetoothGattDescriptor,
                preparedWrite: Boolean,
                responseNeeded: Boolean,
                offset: Int,
                value: ByteArray?
            ) {
                if (responseNeeded) {
                    gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, 0, null)
                }
            }
        }

        val server = bm.openGattServer(context, serverCallback) ?: return
        val service = BluetoothGattService(VMN_SERVICE_UUID, BluetoothGattService.SERVICE_TYPE_PRIMARY)

        val handshakeChar = BluetoothGattCharacteristic(
            VMN_CHAR_HANDSHAKE_UUID,
            BluetoothGattCharacteristic.PROPERTY_READ or BluetoothGattCharacteristic.PROPERTY_WRITE,
            BluetoothGattCharacteristic.PERMISSION_READ or BluetoothGattCharacteristic.PERMISSION_WRITE
        )

        val txChar = BluetoothGattCharacteristic(
            VMN_CHAR_TX_UUID,
            BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
            BluetoothGattCharacteristic.PERMISSION_WRITE
        )

        val rxChar = BluetoothGattCharacteristic(
            VMN_CHAR_RX_UUID,
            BluetoothGattCharacteristic.PROPERTY_NOTIFY,
            BluetoothGattCharacteristic.PERMISSION_READ
        )
        val cccd = BluetoothGattDescriptor(
            CCCD_UUID,
            BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE
        )
        rxChar.addDescriptor(cccd)
        rxCharacteristic = rxChar

        service.addCharacteristic(handshakeChar)
        service.addCharacteristic(txChar)
        service.addCharacteristic(rxChar)
        server.addService(service)
        gattServer = server
    }

    private fun handleIncomingChunk(address: String, charUuid: UUID, chunk: String) {
        val key = "$address:${charUuid}"
        val sb = rxBuffers.getOrPut(key) { StringBuilder() }
        sb.append(chunk)
        while (true) {
            val idx = sb.indexOf("\n")
            if (idx < 0) break
            val line = sb.substring(0, idx)
            sb.delete(0, idx + 1)
            if (line.isBlank()) continue
            val ev = JSObject()
            ev.put("address", address)
            ev.put("channel", if (charUuid == VMN_CHAR_HANDSHAKE_UUID) "handshake" else "data")
            ev.put("payload", line)
            notifyListeners("frameReceived", ev)
        }
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun pairPeer(call: PluginCall) {
        val address = call.getString("address") ?: return call.reject("address required")
        val bt = adapter() ?: return call.reject("Bluetooth unavailable")
        if (!hasAllBtPermissions()) return call.reject("Bluetooth permissions required")

        val device = bt.getRemoteDevice(address)
        if (device.bondState == BluetoothDevice.BOND_BONDED) {
            call.resolve(JSObject().put("paired", true).put("address", address))
            return
        }
        registerBondReceiver()
        pendingBondCall = call
        pendingBondAddress = address
        val started = device.createBond()
        if (!started) {
            pendingBondCall = null
            pendingBondAddress = null
            call.reject("Could not initiate Android system pairing for $address")
        }
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun connectPeer(call: PluginCall) {
        val address = call.getString("address") ?: return call.reject("address required")
        val mode = call.getString("mode") ?: "ble"
        val bt = adapter() ?: return call.reject("Bluetooth unavailable")
        if (!hasAllBtPermissions()) return call.reject("Bluetooth permissions required")

        val device = bt.getRemoteDevice(address)
        stopInternalScans(bt)

        if (mode == "classic") {
            connectRfcommClient(device, call)
        } else {
            connectGattClient(device, call)
        }
    }

    @SuppressLint("MissingPermission")
    private fun connectGattClient(device: BluetoothDevice, call: PluginCall) {
        val addr = device.address
        var resolved = false

        val gattCallback = object : BluetoothGattCallback() {
            override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
                    gattClients[addr] = gatt
                    gatt.requestMtu(247)
                    gatt.discoverServices()
                } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                    gattClients.remove(addr)
                    discoveredPeers[addr]?.connected = false
                    notifyListeners("peerDisconnected", JSObject().put("address", addr).put("connected", false))
                    if (!resolved) {
                        resolved = true
                        call.reject("GATT connection failed or disconnected (status=$status)")
                    }
                }
            }

            override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
                if (status == BluetoothGatt.GATT_SUCCESS) {
                    gattClientMtu[addr] = (mtu - 3).coerceAtLeast(20)
                }
            }

            override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                if (status != BluetoothGatt.GATT_SUCCESS) {
                    if (!resolved) {
                        resolved = true
                        call.reject("GATT service discovery failed ($status)")
                    }
                    return
                }
                val service = gatt.getService(VMN_SERVICE_UUID)
                if (service == null) {
                    if (!resolved) {
                        resolved = true
                        call.reject("Device does not expose the VMN Bluetooth service")
                    }
                    gatt.disconnect()
                    return
                }

                val rxChar = service.getCharacteristic(VMN_CHAR_RX_UUID)
                if (rxChar != null) {
                    gatt.setCharacteristicNotification(rxChar, true)
                    val desc = rxChar.getDescriptor(CCCD_UUID)
                    if (desc != null) {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            gatt.writeDescriptor(desc, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
                        } else {
                            @Suppress("DEPRECATION")
                            desc.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                            @Suppress("DEPRECATION")
                            gatt.writeDescriptor(desc)
                        }
                    }
                }

                discoveredPeers[addr]?.connected = true
                if (!resolved) {
                    resolved = true
                    val ret = JSObject()
                    ret.put("connected", true)
                    ret.put("address", addr)
                    ret.put("mode", "ble")
                    call.resolve(ret)
                }
            }

            @Deprecated("Deprecated in API 33")
            override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
                @Suppress("DEPRECATION")
                val bytes = characteristic.value ?: return
                handleIncomingChunk(addr, characteristic.uuid, bytes.toString(StandardCharsets.UTF_8))
            }

            override fun onCharacteristicChanged(
                gatt: BluetoothGatt,
                characteristic: BluetoothGattCharacteristic,
                value: ByteArray
            ) {
                handleIncomingChunk(addr, characteristic.uuid, value.toString(StandardCharsets.UTF_8))
            }
        }

        device.connectGatt(context, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
    }

    @SuppressLint("MissingPermission")
    private fun connectRfcommClient(device: BluetoothDevice, call: PluginCall) {
        val addr = device.address
        Thread {
            try {
                val socket = device.createRfcommSocketToServiceRecord(VMN_SERVICE_UUID)
                socket.connect()
                rfcommSockets[addr] = socket
                discoveredPeers[addr]?.connected = true
                startRfcommReader(addr, socket)
                call.resolve(JSObject().put("connected", true).put("address", addr).put("mode", "classic"))
            } catch (e: Exception) {
                call.reject("Bluetooth RFCOMM connect failed: ${e.message}")
            }
        }.start()
    }

    @SuppressLint("MissingPermission")
    private fun startRfcommServer() {
        if (rfcommServerRunning) return
        val bt = adapter() ?: return
        rfcommServerRunning = true
        Thread {
            try {
                rfcommServerSocket = bt.listenUsingRfcommWithServiceRecord("VMN-Mesh", VMN_SERVICE_UUID)
                while (rfcommServerRunning) {
                    val socket = rfcommServerSocket?.accept() ?: break
                    val addr = socket.remoteDevice.address
                    rfcommSockets[addr] = socket
                    val rec = upsertPeer(socket.remoteDevice, null, null, "classic")
                    rec.connected = true
                    notifyListeners(
                        "connectionStateChanged",
                        JSObject().put("address", addr).put("name", rec.name).put("connected", true).put("role", "server")
                    )
                    startRfcommReader(addr, socket)
                }
            } catch (_: Exception) {
                rfcommServerRunning = false
            }
        }.start()
    }

    private fun stopRfcommServer() {
        rfcommServerRunning = false
        try {
            rfcommServerSocket?.close()
        } catch (_: Exception) {
        }
        rfcommServerSocket = null
    }

    private fun startRfcommReader(address: String, socket: BluetoothSocket) {
        Thread {
            try {
                val reader = BufferedReader(InputStreamReader(socket.inputStream, StandardCharsets.UTF_8))
                while (true) {
                    val line = reader.readLine() ?: break
                    if (line.isBlank()) continue
                    val ev = JSObject()
                    ev.put("address", address)
                    ev.put("channel", if (line.contains("\"handshake\"")) "handshake" else "data")
                    ev.put("payload", line)
                    notifyListeners("frameReceived", ev)
                }
            } catch (_: Exception) {
            } finally {
                rfcommSockets.remove(address)
                discoveredPeers[address]?.connected = false
                notifyListeners("peerDisconnected", JSObject().put("address", address).put("connected", false))
            }
        }.start()
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun disconnectPeer(call: PluginCall) {
        val address = call.getString("address") ?: return call.reject("address required")
        rfcommSockets.remove(address)?.let {
            try { it.close() } catch (_: Exception) {}
        }
        gattClients.remove(address)?.let {
            try {
                it.disconnect()
                it.close()
            } catch (_: Exception) {}
        }
        gattServerDevices.remove(address)?.let { dev ->
            try { gattServer?.cancelConnection(dev) } catch (_: Exception) {}
        }
        discoveredPeers[address]?.connected = false
        notifyListeners("peerDisconnected", JSObject().put("address", address).put("connected", false))
        call.resolve(JSObject().put("disconnected", true))
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun sendFrame(call: PluginCall) {
        val address = call.getString("address") ?: return call.reject("address required")
        val channel = call.getString("channel") ?: "data"
        val payload = call.getString("payload") ?: return call.reject("payload required")
        val framed = (payload.trimEnd('\n') + "\n").toByteArray(StandardCharsets.UTF_8)

        // 1. RFCOMM socket if active
        rfcommSockets[address]?.let { socket ->
            Thread {
                try {
                    val writer = OutputStreamWriter(socket.outputStream, StandardCharsets.UTF_8)
                    writer.write(String(framed, StandardCharsets.UTF_8))
                    writer.flush()
                    call.resolve(JSObject().put("sent", true))
                } catch (e: Exception) {
                    call.reject("RFCOMM send failed: ${e.message}")
                }
            }.start()
            return
        }

        // 2. GATT Client (writing to server's TX or Handshake char)
        gattClients[address]?.let { gatt ->
            val service = gatt.getService(VMN_SERVICE_UUID)
            val charUuid = if (channel == "handshake") VMN_CHAR_HANDSHAKE_UUID else VMN_CHAR_TX_UUID
            val ch = service?.getCharacteristic(charUuid)
            if (ch == null) {
                call.reject("VMN GATT characteristic not found")
                return
            }
            val chunkSize = gattClientMtu[address] ?: 20
            Thread {
                try {
                    var offset = 0
                    while (offset < framed.size) {
                        val end = (offset + chunkSize).coerceAtMost(framed.size)
                        val chunk = framed.copyOfRange(offset, end)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            gatt.writeCharacteristic(ch, chunk, BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT)
                        } else {
                            @Suppress("DEPRECATION")
                            ch.value = chunk
                            @Suppress("DEPRECATION")
                            gatt.writeCharacteristic(ch)
                        }
                        offset = end
                        Thread.sleep(15)
                    }
                    call.resolve(JSObject().put("sent", true))
                } catch (e: Exception) {
                    call.reject("GATT write failed: ${e.message}")
                }
            }.start()
            return
        }

        // 3. GATT Server (notifying connected client via RX char)
        gattServerDevices[address]?.let { dev ->
            val rxChar = rxCharacteristic
            if (rxChar == null) {
                call.reject("GATT RX characteristic unavailable")
                return
            }
            Thread {
                try {
                    val chunkSize = 20
                    var offset = 0
                    while (offset < framed.size) {
                        val end = (offset + chunkSize).coerceAtMost(framed.size)
                        val chunk = framed.copyOfRange(offset, end)
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            gattServer?.notifyCharacteristicChanged(dev, rxChar, false, chunk)
                        } else {
                            @Suppress("DEPRECATION")
                            rxChar.value = chunk
                            @Suppress("DEPRECATION")
                            gattServer?.notifyCharacteristicChanged(dev, rxChar, false)
                        }
                        offset = end
                        Thread.sleep(15)
                    }
                    call.resolve(JSObject().put("sent", true))
                } catch (e: Exception) {
                    call.reject("GATT notify failed: ${e.message}")
                }
            }.start()
            return
        }

        call.reject("Peer $address is not connected")
    }

    @PluginMethod
    fun startVoiceExperiment(call: PluginCall) {
        val ret = JSObject()
        ret.put("supported", false)
        ret.put(
            "reason",
            "Experimental Bluetooth Classic voice transport is unverified on this device; use Wi-Fi Direct or WebRTC for voice."
        )
        call.resolve(ret)
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun openBluetoothEnablePrompt(call: PluginCall) {
        try {
            val intent = Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("opened", true))
        } catch (e: Exception) {
            call.reject("Could not open Bluetooth enable prompt: ${e.message}")
        }
    }

    @PluginMethod
    fun openWifiSettings(call: PluginCall) {
        try {
            val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                Intent(Settings.Panel.ACTION_WIFI)
            } else {
                Intent(Settings.ACTION_WIFI_SETTINGS)
            }.apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
            context.startActivity(intent)
            call.resolve(JSObject().put("opened", true))
        } catch (e: Exception) {
            call.reject("Could not open Wi-Fi settings: ${e.message}")
        }
    }

    @PluginMethod
    fun openAppSettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                data = Uri.fromParts("package", context.packageName, null)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("opened", true))
        } catch (e: Exception) {
            call.reject("Could not open app settings: ${e.message}")
        }
    }

    @SuppressLint("MissingPermission")
    override fun handleOnDestroy() {
        super.handleOnDestroy()
        adapter()?.let { stopInternalScans(it) }
        stopBleAdvertisingOnly()
        stopRfcommServer()
        if (discoveryReceiverRegistered) {
            try { context.unregisterReceiver(discoveryReceiver) } catch (_: Exception) {}
            discoveryReceiverRegistered = false
        }
        if (bondReceiverRegistered) {
            try { context.unregisterReceiver(bondReceiver) } catch (_: Exception) {}
            bondReceiverRegistered = false
        }
        rfcommSockets.values.forEach { try { it.close() } catch (_: Exception) {} }
        gattClients.values.forEach { try { it.disconnect(); it.close() } catch (_: Exception) {} }
        try { gattServer?.close() } catch (_: Exception) {}
    }
}
