package org.vmn.mesh

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.net.wifi.p2p.WifiP2pConfig
import android.net.wifi.p2p.WifiP2pManager
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.Socket

/**
 * Native Android Wi-Fi Direct (Wi-Fi P2P) plugin for offline peer discovery,
 * local TCP messaging with ACK, and experimental UDP PCM local voice calling.
 */
@CapacitorPlugin(name = "VmnWifiDirect")
class VmnWifiDirectPlugin : Plugin() {

    private val tcpPort = 8988
    private val udpAudioPort = 8989
    private var manager: WifiP2pManager? = null
    private var channel: WifiP2pManager.Channel? = null

    @Volatile
    private var audioCallActive = false

    override fun load() {
        manager = context.getSystemService(Context.WIFI_P2P_SERVICE) as? WifiP2pManager
        channel = manager?.initialize(context, context.mainLooper, null)
    }

    @PluginMethod
    fun checkAvailability(call: PluginCall) {
        val ret = JSObject()
        ret.put("supported", manager != null && channel != null)
        ret.put("enabled", manager != null)
        call.resolve(ret)
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun discoverPeers(call: PluginCall) {
        val mgr = manager ?: return call.reject("Wi-Fi P2P not supported")
        val ch = channel ?: return call.reject("Wi-Fi P2P channel unavailable")

        mgr.discoverPeers(ch, object : WifiP2pManager.ActionListener {
            override fun onSuccess() {
                mgr.requestPeers(ch) { peerList ->
                    val peers = JSArray()
                    peerList.deviceList.forEach { dev ->
                        val obj = JSObject()
                        obj.put("id", dev.deviceAddress)
                        obj.put("name", dev.deviceName ?: "Wi-Fi Direct Peer")
                        obj.put("transport", "wifi-direct")
                        obj.put("connected", dev.status == 0)
                        peers.put(obj)
                    }
                    val ret = JSObject()
                    ret.put("peers", peers)
                    call.resolve(ret)
                }
            }

            override fun onFailure(reason: Int) {
                call.reject("Wi-Fi Direct discovery failed (code $reason)")
            }
        })
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun connectPeer(call: PluginCall) {
        val address = call.getString("deviceAddress") ?: return call.reject("deviceAddress required")
        val mgr = manager ?: return call.reject("Wi-Fi P2P not supported")
        val ch = channel ?: return call.reject("Wi-Fi P2P channel unavailable")

        val config = WifiP2pConfig().apply { deviceAddress = address }
        mgr.connect(ch, config, object : WifiP2pManager.ActionListener {
            override fun onSuccess() {
                mgr.requestConnectionInfo(ch) { info ->
                    val ret = JSObject()
                    ret.put("connected", info.groupFormed)
                    ret.put("groupOwnerIp", info.groupOwnerAddress?.hostAddress ?: "")
                    call.resolve(ret)
                }
            }

            override fun onFailure(reason: Int) {
                call.reject("Wi-Fi Direct connect failed (code $reason)")
            }
        })
    }

    @PluginMethod
    fun sendMessage(call: PluginCall) {
        val ip = call.getString("ip") ?: return call.reject("ip required")
        val messageId = call.getString("messageId") ?: return call.reject("messageId required")
        val payload = call.getString("payload") ?: ""

        Thread {
            try {
                Socket(ip, tcpPort).use { socket ->
                    val writer = OutputStreamWriter(socket.getOutputStream())
                    writer.write("$messageId|$payload\n")
                    writer.flush()
                    val reader = BufferedReader(InputStreamReader(socket.getInputStream()))
                    val ack = reader.readLine()
                    val ret = JSObject()
                    ret.put("ack", ack == "ACK:$messageId")
                    call.resolve(ret)
                }
            } catch (e: Exception) {
                call.reject("Wi-Fi Direct TCP send failed: ${e.message}")
            }
        }.start()
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun startLocalAudioCall(call: PluginCall) {
        val ip = call.getString("ip") ?: return call.reject("ip required")
        if (audioCallActive) {
            audioCallActive = false
            val ret = JSObject()
            ret.put("active", false)
            ret.put("reason", "Stopped local Wi-Fi Direct audio call")
            call.resolve(ret)
            return
        }

        audioCallActive = true
        Thread {
            val sampleRate = 16000
            val minBuf = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            )
            val recorder = AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                minBuf
            )
            val player = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(sampleRate)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setBufferSizeInBytes(minBuf)
                .build()

            try {
                DatagramSocket(udpAudioPort).use { udp ->
                    val targetAddr = InetAddress.getByName(ip)
                    val sendBuf = ByteArray(1024)
                    val recvBuf = ByteArray(1024)
                    recorder.startRecording()
                    player.play()

                    // Receiver thread
                    val rxThread = Thread {
                        while (audioCallActive) {
                            try {
                                val pkt = DatagramPacket(recvBuf, recvBuf.size)
                                udp.receive(pkt)
                                player.write(pkt.data, 0, pkt.length)
                            } catch (_: Exception) {
                                break
                            }
                        }
                    }
                    rxThread.start()

                    // Sender loop
                    while (audioCallActive) {
                        val read = recorder.read(sendBuf, 0, sendBuf.size)
                        if (read > 0) {
                            udp.send(DatagramPacket(sendBuf, read, targetAddr, udpAudioPort))
                        }
                    }
                }
            } finally {
                audioCallActive = false
                recorder.stop()
                recorder.release()
                player.stop()
                player.release()
            }
        }.start()

        val ret = JSObject()
        ret.put("active", true)
        call.resolve(ret)
    }
}

