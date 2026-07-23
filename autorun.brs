' TomorrowOS BrightSign autorun
' Pattern matches working testappBrightSign (SetPort + sleep before Show).
' SD root: autorun.brs, index.html, main.js, platform-brightsign.js, style.css, ...
' Display size follows BrightSign docs: roVideoMode.GetResX/GetResY for the graphics plane.

Function TomorrowNormalizeVideoPath(path As Dynamic) As String
    p = ""
    if type(path) = "roString" then p = path
    if type(path) = "String" then p = path
    if p = "" then return ""

    if LCase(Left(p, 12)) = "file:///sd:/" then return "sd:/" + Mid(p, 13)
    if LCase(Left(p, 4)) = "sd:/" then return p
    if LCase(Left(p, 12)) = "/storage/sd/" then return "sd:/" + Mid(p, 13)
    if Left(p, 1) = "/" then return p
    return "sd:/" + p
End Function

Function TomorrowVideoTransform(orientation As Dynamic) As String
    orient = ""
    if type(orientation) = "roString" then orient = orientation
    if type(orientation) = "String" then orient = orientation

    if orient = "portrait-right" then return "rot270"
    if orient = "portrait-left" then return "rot90"
    return "identity"
End Function

' Graphics-plane rectangle (BrightSign coordinate system for HtmlWidget / video).
' Falls back to 1920x1080 if roVideoMode is unavailable.
Function TomorrowDisplayRect() As Object
    gaa = GetGlobalAA()
    w = 1920
    h = 1080
    if type(gaa) = "roAssociativeArray" then
        if gaa.DoesExist("displayWidth") then
            if gaa.displayWidth >= 64 then w = gaa.displayWidth
        endif
        if gaa.DoesExist("displayHeight") then
            if gaa.displayHeight >= 64 then h = gaa.displayHeight
        endif
    endif
    return CreateObject("roRectangle", 0, 0, w, h)
End Function

Sub TomorrowInitDisplaySize()
    gaa = GetGlobalAA()
    w = 1920
    h = 1080
    vm = CreateObject("roVideoMode")
    if type(vm) = "roVideoMode" then
        ' Do not call SetMode here - changing mode can reboot the player.
        ' Query the current graphics plane only (official GetResX/GetResY).
        w = vm.GetResX()
        h = vm.GetResY()
    endif
    if w < 64 then w = 1920
    if h < 64 then h = 1080
    gaa.displayWidth = w
    gaa.displayHeight = h
    print "[TomorrowOS] graphics plane "; w; "x"; h
End Sub

Sub TomorrowReplyVideoCommand(h As Object, requestId As Dynamic, ok As Boolean, message As String)
    if requestId = invalid then return
    h.PostJSMessage({
        tomorrowos_video_response: "1",
        requestId: requestId,
        ok: ok,
        message: message
    })
End Sub

Function TomorrowCommandSlot(command As Object) As Integer
    slot = 0
    if type(command) = "roAssociativeArray" then
        if type(command.slot) = "roInt" or type(command.slot) = "roInteger" then slot = command.slot
        if type(command.slot) = "roFloat" then slot = Int(command.slot)
    endif
    if slot = 1 then return 1
    return 0
End Function

Function TomorrowCommandZIndex(command As Object, state As Object) As Integer
    zIndex = state.nextZIndex
    if type(command) = "roAssociativeArray" then
        if type(command.zIndex) = "roInt" or type(command.zIndex) = "roInteger" then zIndex = command.zIndex
        if type(command.zIndex) = "roFloat" then zIndex = Int(command.zIndex)
    endif
    if zIndex < 1 then zIndex = 1
    return zIndex
End Function

Function TomorrowEnsureVideoPlayer(state As Object, slot As Integer, msgPort As Object) As Object
    videoPlayer = state.videoPlayers[slot]
    if type(videoPlayer) <> "roVideoPlayer" then
        videoPlayer = CreateObject("roVideoPlayer")
        if type(videoPlayer) <> "roVideoPlayer" then return invalid
        videoPlayer.SetPort(msgPort)
        videoPlayer.SetRectangle(TomorrowDisplayRect())
        videoPlayer.SetViewMode("FillScreenAndCentered")
        state.videoPlayers[slot] = videoPlayer
    endif
    return videoPlayer
End Function

Sub TomorrowStopVideoSlot(state As Object, slot As Integer)
    videoPlayer = state.videoPlayers[slot]
    if type(videoPlayer) = "roVideoPlayer" then
        videoPlayer.StopClear()
    endif
End Sub

Sub TomorrowStopAllVideos(state As Object)
    TomorrowStopVideoSlot(state, 0)
    TomorrowStopVideoSlot(state, 1)
    state.activeSlot = -1
End Sub

Function TomorrowHandleVideoCommand(h As Object, msgPort As Object, state As Object, command As Object) As Object
    if type(command) <> "roAssociativeArray" then return state
    if command.Lookup("tomorrowos_video_cmd") <> "1" then return state

    requestId = command.requestId
    action = ""
    if type(command.action) = "roString" then action = command.action
    if type(command.action) = "String" then action = command.action

    if action = "stop" then
        showHtml = true
        if command.showHtml = false then showHtml = false

        if showHtml then
            h.SetAlpha(255)
            h.Raise()
            sleep(80)
        endif
        TomorrowStopAllVideos(state)
        print "[TomorrowOS][roVideoPlayer] stop showHtml="; showHtml
        TomorrowReplyVideoCommand(h, requestId, true, "stopped")
        return state
    endif

    if action <> "play" then
        TomorrowReplyVideoCommand(h, requestId, false, "unknown video command")
        return state
    endif

    bsPath = TomorrowNormalizeVideoPath(command.path)
    if bsPath = "" then
        h.SetAlpha(255)
        h.Raise()
        TomorrowReplyVideoCommand(h, requestId, false, "missing video path")
        return state
    endif

    slot = TomorrowCommandSlot(command)
    zIndex = TomorrowCommandZIndex(command, state)
    videoPlayer = TomorrowEnsureVideoPlayer(state, slot, msgPort)
    if type(videoPlayer) <> "roVideoPlayer" then
        h.SetAlpha(255)
        h.Raise()
        TomorrowReplyVideoCommand(h, requestId, false, "roVideoPlayer is not available")
        return state
    endif

    transform = TomorrowVideoTransform(command.orientation)
    loopMode = "NoLoop"
    if command.loop = true then loopMode = "AlwaysLoop"

    videoPlayer.SetRectangle(TomorrowDisplayRect())
    videoPlayer.SetViewMode("FillScreenAndCentered")
    videoPlayer.SetTransform(transform)
    videoPlayer.SetLoopMode(loopMode)

    playParams = {
        Filename: bsPath,
        ViewMode: "FillScreenAndCentered",
        Transform: transform,
        LoopMode: loopMode,
        ZIndex: zIndex
    }

    print "[TomorrowOS][roVideoPlayer] play slot="; slot; " z="; zIndex; " "; bsPath; " transform="; transform; " loop="; loopMode
    ok = videoPlayer.PlayFile(playParams)
    print "[TomorrowOS][roVideoPlayer] PlayFile ok="; ok
    if ok then
        state.activeSlot = slot
        state.nextZIndex = zIndex + 1
        if state.nextZIndex > 1000 then state.nextZIndex = 2
        seekMs = 0
        if type(command.seekMs) = "roInt" or type(command.seekMs) = "roInteger" then seekMs = command.seekMs
        if type(command.seekMs) = "roFloat" then seekMs = Int(command.seekMs)
        if seekMs > 0 then videoPlayer.Seek(seekMs)
        hideHtmlDelayMs = 0
        if type(command.hideHtmlDelayMs) = "roInt" or type(command.hideHtmlDelayMs) = "roInteger" then hideHtmlDelayMs = command.hideHtmlDelayMs
        if type(command.hideHtmlDelayMs) = "roFloat" then hideHtmlDelayMs = Int(command.hideHtmlDelayMs)
        if hideHtmlDelayMs > 0 then sleep(hideHtmlDelayMs)
        h.SetAlpha(0)
        TomorrowReplyVideoCommand(h, requestId, true, "playing")
    else
        h.SetAlpha(255)
        h.Raise()
        TomorrowReplyVideoCommand(h, requestId, false, "roVideoPlayer.PlayFile failed")
    endif

    return state
End Function

Sub Main()
    ' Required for multi-plane HTML + video on BrightSign (official samples).
    EnableZoneSupport(1)

    TomorrowInitDisplaySize()

    msgPort = CreateObject("roMessagePort")
    videoPlayers = CreateObject("roArray", 2, true)
    videoPlayers.Push(invalid)
    videoPlayers.Push(invalid)
    videoState = {
        videoPlayers: videoPlayers,
        activeSlot: -1,
        nextZIndex: 2
    }

    r = TomorrowDisplayRect()

    ' Chromium 120 (BOS 9.1+): iframes default to no Node / BS objects.
    ' trusted_iframes_enabled restores access for quiet-state + CMS widget iframes.
    ' On 8.5.x the flag is unknown and CreateObject may return invalid - fall back.
    config = {
        url: "file:///sd:/index.html"
        nodejs_enabled: true
        brightsign_js_objects_enabled: true
        javascript_enabled: true
        mouse_enabled: true
        focus_enabled: true
        storage_path: "SD:"
        storage_quota: 1073741824
        hwz_default: "on"
        security_params: {
            trusted_iframes_enabled: true
        }
    }

    h = CreateObject("roHtmlWidget", r, config)
    if type(h) <> "roHtmlWidget" then
        print "[TomorrowOS] HtmlWidget with trusted_iframes_enabled failed; retrying without (8.5.x)"
        config.security_params.Delete("trusted_iframes_enabled")
        h = CreateObject("roHtmlWidget", r, config)
    endif
    if type(h) <> "roHtmlWidget" then
        print "[TomorrowOS] HtmlWidget create failed even without trusted_iframes_enabled"
        return
    endif
    h.SetPort(msgPort)

    ' Same 10s delay as testappBrightSign - lets storage/network settle before Show.
    sleep(10000)

    h.Show()

    while true
        msg = wait(0, msgPort)
        print "type(msg)="; type(msg)
        if type(msg) = "roHtmlWidgetEvent" then
            eventData = msg.GetData()
            if type(eventData) = "roAssociativeArray" and type(eventData.reason) = "roString" then
                print "reason = "; eventData.reason
                if eventData.reason = "load-error" then
                    print "message = "; eventData.message
                else if eventData.reason = "message" then
                    command = eventData.message
                    if type(command) = "roAssociativeArray" then
                        videoState = TomorrowHandleVideoCommand(h, msgPort, videoState, command)
                    endif
                endif
            endif
        endif
    end while

End Sub
