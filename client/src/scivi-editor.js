
window.$ = require("jquery");
window.jQuery = $;
require("jquery-ui/ui/version");
require("jquery-ui/ui/ie");
require("jquery-ui/ui/data");
require("jquery-ui/ui/plugin");
require("jquery-ui/ui/focusable");
require("jquery-ui/ui/keycode");
require("jquery-ui/ui/position");
require("jquery-ui/ui/safe-active-element");
require("jquery-ui/ui/safe-blur");
require("jquery-ui/ui/scroll-parent");
require("jquery-ui/ui/disable-selection");
require("jquery-ui/ui/tabbable");
require("jquery-ui/ui/unique-id");
require("jquery-ui/ui/widget");
require("jquery-ui/ui/widgets/button");
require("jquery-ui/ui/widgets/mouse");
require("jquery-ui/ui/widgets/draggable");
require("jquery-ui/ui/widgets/resizable");
require("jquery-ui/ui/widgets/dialog");
require("jquery-ui/ui/widgets/slider");
require("jquery-ui/ui/widgets/tabs");
require("jquery-ui/ui/widgets/progressbar");
require("jquery-contextmenu");
require("jquery.cookie");
var Split = require("split.js");
var D3NE = require("d3-node-editor");
var FileSaver = require("file-saver");

window.SCIVI = require("./scivi-functions.js");

const VISUALIZATION_MODE = 1;
const IOT_PROGRAMMING_MODE = 2;
const MIXED_MODE = 3;

const EDITOR_SPINNER = 1;
const VIS_SPINNER = 2;

module.exports = SciViEditor;

function SciViEditor()
{
    SciViEditor.prototype.components = {};
    SciViEditor.prototype.componentsByUID = {};
    SciViEditor.prototype.sockets = {};
    SciViEditor.prototype.editor = null;
    SciViEditor.prototype.engine = null;
    SciViEditor.prototype.inVisualization = false;
    SciViEditor.prototype.visuals = null;
    SciViEditor.prototype.comms = {};
    SciViEditor.prototype.commsReconnects = {};
    SciViEditor.prototype.addressCorrespondences = {};
    SciViEditor.prototype.mode = null;
    SciViEditor.prototype.selectedNode = null;
    SciViEditor.prototype.command_socket = null;
    SciViEditor.prototype.apiResponses = {};
    // Forked (or shared-backend) mode means that some SciVi client formed a templated DFD for immediate run and spawned
    // another client (aka forked) that should connect to exactly the same server instance (backend) as the spawner.
    SciViEditor.prototype.forked = false;
}

SciViEditor.prototype.run = function (mode)
{
    var container = $("#scivi_node_editor")[0];
    var components = $.map(this.components, (value, key) => { return value });
    var editor = new D3NE.NodeEditor("SciViNodeEditor@0.1.0", container, components);
    var engine = new D3NE.Engine("SciViNodeEditor@0.1.0", components);
    var processingAllowed = true;

    this.mode = mode;
    this.selectedNode = null;

    Split(["#scivi_editor_left", "#scivi_editor_right"], {
        gutterSize: 8,
        sizes: [12, 88],
        minSize: 0,
        onDrag: () => { editor.view.resize(); }
    });
    Split(["#scivi_editor_top", "#scivi_editor_bottom"], {
        gutterSize: 8,
        direction: 'vertical',
        sizes: [85, 15],
        minSize: 0,
        onDrag: () => { editor.view.resize(); }
    });

    $("#scivi_btn_visualize").html(this.runButtonName(mode));
    $("#scivi_btn_visualize_alt").html(this.runButtonName(mode));

    editor.view.resize();

    editor.view.areaClick = () => {
        if (editor.view.pickedOutput !== null)
            editor.view.pickedOutput = null;
        else {
            editor.selected.clear();
            this.selectNode(null);
            this.selectedNode = null;
        }
        editor.view.update();
    };

    editor.eventListener.on("nodeselect", (node) => {
        if (node !== this.selectedNode) {
            this.selectedNode = node;
            this.selectNode(node);
        }
    });

    editor.eventListener.on("noderemove", (node) => {
        this.selectedNode = null;
        this.selectNode(null);
    });

    editor.eventListener.on("connectioncreate connectionremove", () => {
        if (processingAllowed) {
            setTimeout(() => {
                this.process();
                if (this.selectedNode)
                    this.selectNode(this.selectedNode);
            }, 1);
        }
    });

    editor.eventListener.on("nodecreate noderemove", () => {
        if (processingAllowed) {
            setTimeout(() => {
                this.process();
            }, 1);
        }
    });

    $("#scivi_btn_rmnode").click(() => {
        var nodes = editor.selected.getNodes();
        if (nodes.length > 0)
            editor.removeNode(nodes[0]);
    });

    const clickCB = (e) => {
        if (this.inVisualization && e.shiftKey) {
            this.saveFile(JSON.stringify(this.taskOnto), "task.ont", ".ont", "text/plain;charset=utf-8", true)
        } else {
            this.startVisualization();
        }
    }
    $("#scivi_btn_visualize").click(clickCB);
    $("#scivi_btn_visualize_alt").click(clickCB);

    $("#scivi_btn_save").click(() => {
        var content = JSON.stringify(editor.toJSON(), function(key, value) {
            return key === "cache" ? undefined : value;
        });
        this.saveFile(content, "dataflow.json", ".json", "text/plain;charset=utf-8", true)
    });

    $("#scivi_btn_load").click(() => {
        processingAllowed = false;
        var element = document.createElement("input");
        element.setAttribute("type", "file");
        element.addEventListener("change", () => {
            var reader = new FileReader();
            reader.onload = async (e) => {
                if (this.selectedNode) {
                    this.selectedNode = null;
                    this.selectNode(null);
                }
                await editor.fromJSON(JSON.parse(e.target.result));
                this.extendNodes();
                processingAllowed = true;
            };
            reader.readAsText(element.files[0]);
        }, false);
        element.click();
    });

    /*$("#scivi_btn_fs").click(function() {
        if (document.fullscreenElement ||
            document.webkitFullscreenElement ||
            document.mozFullScreenElement ||
            document.msFullscreenElement) {
            if (document.exitFullscreen)
                document.exitFullscreen();
            else if (document.mozCancelFullScreen)
                document.mozCancelFullScreen();
            else if (document.webkitExitFullscreen)
                document.webkitExitFullscreen();
            else if (document.msExitFullscreen)
                document.msExitFullscreen();
        } else {
            var element = document.getElementById("embrace");
            if (element.requestFullscreen)
                element.requestFullscreen();
            else if (element.mozRequestFullScreen)
                element.mozRequestFullScreen();
            else if (element.webkitRequestFullscreen)
                element.webkitRequestFullscreen(Element.ALLOW_KEYBOARD_INPUT);
            else if (element.msRequestFullscreen)
                element.msRequestFullscreen();
        }
    });*/

    /*$("#scivi_btn_poll").click(() => {
        // FIXME: address.
        this.startComm("ws://192.168.4.1:81/", {}, [ 0xE1 ]);
    });*/

    this.editor = editor;
    this.engine = engine;

    this.visuals = [];

    this.forked = false;

    const urlParams = new URLSearchParams(window.location.search);
    const preset = urlParams.get("preset");
    if (preset !== null) {
        const autorun = urlParams.get("start");
        this.showSpinner(EDITOR_SPINNER);
        $.getJSON("preset/" + preset, async (data) => {
            this.hideSpinner(EDITOR_SPINNER);
            await editor.fromJSON(data);
            this.extendNodes();
            if (autorun)
                this.startVisualization();
        });
    } else {
        const forkTemplate = urlParams.get("forktemplate");
        if (forkTemplate !== null) {
            const storage = opener.sciviStorage;
            if (storage) {
                const template = storage[forkTemplate];
                if (template) {
                    const autorun = urlParams.get("start");
                    if (autorun) {
                        $(".scivi_slide_1").hide();
                        $("#scivi_btn_visualize").hide();
                    }
                    const runTemplate = async () => {
                        this.forked = true;
                        await editor.fromJSON(JSON.parse(template));
                        this.extendNodes();
                        if (autorun)
                            this.startVisualization();
                    };
                    runTemplate();
                }
            }
        }
    }

    //--------------- connect to server -----------------
    if (window.location.protocol === "http:") {
        let addr = document.URL.split(':')[1].slice(2);
        let port = $.cookie("CommandServerPort")
        this.command_socket = new WebSocket("ws://" + addr + ":" + port);
        this.command_socket.onopen = (event) => 
        {
            console.log("Connected to command server at", addr, ":", port);
        };
        this.command_socket.onclose = (event) => 
        {
            if (event.wasClean)
                console.log(`Connection with command server was closed. Code=${event.code}, reason = ${event.reason}`);
            else
                alert("Connection was broken with " + addr + ":" + port);
        };
        this.command_socket.onerror = (error) => 
        {
            alert("Command Server Error. See log for details");
            console.log("Command Server Error", error);
        };
        this.command_socket.onmessage = (event) =>
        {
            var msg = JSON.parse(event.data);
            switch(msg.command)
            {
                case "wait_for_initialization": {
                    let progress = msg.progress;
                    $("#scivi_load_progressbar").progressbar({value: progress});
                } break;
                case "wait_for_destruction": {
                } break;
                case "api_response": {
                    let responseKey = `${msg.caller}::${msg.api}`;
                    if (this.apiResponses[responseKey] !== undefined) {
                        this.apiResponses[responseKey].resolve(this.parseAPITypes(msg.outputs, msg.types));
                        delete this.apiResponses[responseKey];
                    }
                } break;
                case "error": {
                    this.showError(msg.message);
                } break;
                default: console.warn("Unknown message from command server", msg); break;
            }
        };
    }
}

SciViEditor.prototype.startVisualization = function ()
{
    if (!this.inVisualization)
    {
        if (this.mode == VISUALIZATION_MODE)// no wait server if it's just visualization mode
        {
            this.inVisualization = true;
            this.clearViewport();
            this.process();
            $(".scivi_slide").css({"transform": "translateX(-100%)"});
            $("#scivi_btn_visualize").html("◀");
            $("#scivi_btn_visualize").css({"padding-left": "10px", "padding-right": "10px"});
            $(".scivi_menu").css({"margin-left": "20px"});
        }
        else
        {
            document.getElementById('scivi_loadscreen').style.display = 'block';
            $("#scivi_load_progressbar").progressbar({
                        value: 0.0,
                        max: 1.0
                    });
            //load dfd to server
            if (this.mode == IOT_PROGRAMMING_MODE) 
                this.uploadEON();
            else if (this.mode == MIXED_MODE) 
                this.runMixed();
        }
    } else {
        this.inVisualization = false;
        this.clearViewport();
        this.process();
        $(".scivi_slide").css({"transform": "translateX(0%)"});
        $("#scivi_btn_visualize").html(this.runButtonName(this.mode));
        $("#scivi_btn_visualize").css({"padding-left": "15px", "padding-right": "10px"});
        $(".scivi_menu").css({"margin-left": "calc(100vw - 120px)"});
        if (this.mode == MIXED_MODE) {
            this.stopMixed();
        }
    }
}

SciViEditor.prototype.uploadEON = function ()
{
    // FIXME: this mode is deprecated.
    var content = JSON.stringify(this.editor.toJSON(), (key, value) => {
        return key === "cache" ? undefined : value;
    });
    $.post("/gen_eon", content, (data) => {
        document.getElementById('scivi_loadscreen').style.display = 'none';
        if (data["error"]) {
            this.showError(data["error"]);
            return;
        }

        this.inVisualization = true;
        this.clearViewport();
        this.process();
        $(".scivi_slide").css({"transform": "translateX(-100%)"});
        $("#scivi_btn_visualize").html("◀");
        $("#scivi_btn_visualize").css({"padding-left": "10px", "padding-right": "10px"});
        $(".scivi_menu").css({"margin-left": "20px"});

        var ont = data["ont"];
        var eon = data["eon"];

        var upEonDiv = $("<div class='scivi_upload_eon'>");
        var ontoDiv = $("<div style='display: table-row;'>");
        var ontoLbl = $("<div style='display: table-cell;'>").html("Task ontology: " + ont["nodes"].length + " nodes, " + ont["relations"].length + " edges");
        var dlOntoBtn = $("<button class='ui-widget scivi_button' style='display: table-cell;'>").html("Download");
        var eonDiv = $("<div style='display: table-row;'>").html("EON blob: " + eon.length + " bytes");
        var uplDiv = $("<div style='display: table-row;'>");
        var uplAddr = $("<div style='display: table-cell;'>");
        var targetAddressLbl = $("<label>").html("Device address: ");
        var targetAddressTxt = $("<input class='ui-widget' type='text' value='192.168.4.1:81' style='margin-right: 5px;'>");
        var uploadBtn = $("<button class='ui-widget scivi_button' style='display=table-cell;'>").html("Upload");

        dlOntoBtn.click(() => {
            this.saveFile(JSON.stringify(ont), "task.ont", ".ont", "text/plain;charset=utf-8", true);
        });

        uploadBtn.click(() => {
            console.log(targetAddressTxt.val());
            var webSocket = new WebSocket("ws://" + targetAddressTxt.val());
            webSocket.onopen = (evt) => {
                console.log("WebSocket open");
                console.log(eon);
                webSocket.send(Uint8Array.from(eon));
                webSocket.close();
            };
            webSocket.onclose = (evt) => { console.log("WebSocket close"); };
            webSocket.onerror = (evt) => { console.log(evt); };
            webSocket.onmessage = (evt) => { console.log(evt); };
        });

        ontoDiv.append(ontoLbl);
        ontoDiv.append(dlOntoBtn);

        uplAddr.append(targetAddressLbl);
        uplAddr.append(targetAddressTxt);

        uplDiv.append(uplAddr);
        uplDiv.append(uploadBtn);

        upEonDiv.append(ontoDiv);
        upEonDiv.append(eonDiv);
        upEonDiv.append(uplDiv);

        $("#scivi_viewport").empty();
        $("#scivi_viewport").append(upEonDiv);
    });
}

SciViEditor.prototype.runMixed = function ()
{
    const content = JSON.stringify(this.editor.toJSON(), (key, value) => {
        return key === "cache" ? undefined : value;
    });
    const genMixedUrl = this.forked ? "/gen_mixed_forked" : "/gen_mixed";
    $.post(genMixedUrl, content, (data) => {
        document.getElementById('scivi_loadscreen').style.display = 'none';
        if (data["error"]) 
        {
            this.showError(data["error"]);
            return;
        }
        this.inVisualization = true;
        this.clearViewport();
        this.process();
        $(".scivi_slide").css({"transform": "translateX(-100%)"});
        $("#scivi_btn_visualize").html("◀");
        $("#scivi_btn_visualize").css({"padding-left": "10px", "padding-right": "10px"});
        $(".scivi_menu").css({"margin-left": "20px"});

        const compRes = data["compRes"];
        // Expected resource format:
        // { address: "IP:Port", corTable: correspondences, eon: [bytes] }
        // if eon.length == 0, this means serverside resource, else edge resource.

        compRes.forEach((res) => {
            if (res.eon.length > 0) {
                res.eon.unshift(0x0E);
                this.startComm("ws://" + res.address + "/", res.corTable, res.eon);
            } else {
                this.startComm("ws://" + res.address + "/", res.corTable);
            }
        });
    });
}

SciViEditor.prototype.stopMixed = function ()
{
    this.cleanupComms();
    $.post("/stop_execer", {}, (data) => { if (data["error"]) this.showError(data["error"]); });
}

SciViEditor.prototype.registerNode = function (name, uid, inputs, outputs, workerFunc, settingsFunc)
{
    var sockets = this.sockets;
    var _this = this;
    var node = new D3NE.Component(name,
    {
        builder(node) {
            inputs.forEach((item) => {
                if (sockets[item["type"]] === undefined)
                    sockets[item["type"]] = new D3NE.Socket(item["type"], item["type"], "");
                node.addInput(new D3NE.Input(item["name"], sockets[item["type"]]));
            });
            outputs.forEach((item) => {
                if (sockets[item["type"]] === undefined)
                    sockets[item["type"]] = new D3NE.Socket(item["type"], item["type"], "");
                node.addOutput(new D3NE.Output(item["name"], sockets[item["type"]]));
            });
            settingsFunc(node);
            if (node.inlineSettingsCtrl !== undefined) {
                node.addControl(new D3NE.Control("<div></div>", (element, control) => {
                    element.appendChild(node.inlineSettingsCtrl);
                }));
            }
            return node;
        },
        async worker(node, inputs, outputs) {
            try {
                await workerFunc(node, inputs, outputs);
            } catch(err) {
                _this.showError(err);
            }
        }
    });
    node.syncSettings = settingsFunc;
    this.components[name] = node;
    this.componentsByUID[uid] = node;
}

SciViEditor.prototype.createNodeFromProto = function (nodeProto, position)
{
    var node = nodeProto.builder(nodeProto.newNode());
    node.position = position;
    node.syncSettings = nodeProto.syncSettings;
    this.editor.addNode(node);
    this.editor.view.update();
    return node;
}

SciViEditor.prototype.createNode = function (name)
{
    var container = $("#scivi_node_editor")[0];
    this.createNodeFromProto(this.components[name],
                             [(container.clientWidth / 2 - this.editor.view.transform.x) / this.editor.view.transform.k,
                              (container.clientHeight / 2 - this.editor.view.transform.y) / this.editor.view.transform.k]);
}

SciViEditor.prototype.selectNode = function (node)
{
    if (node) {
        $("#scivi_settings_title").html(node.title);
        $("#scivi_settings_title").show();
        $("#scivi_btn_rmnode").show();
        $("#scivi_settings_content").empty();
        node.syncSettings(node);
        if (node.settingsCtrl)
            $("#scivi_settings_content").append($(node.settingsCtrl));
    } else {
        $("#scivi_settings_title").hide();
        $("#scivi_btn_rmnode").hide();
        $("#scivi_settings_content").empty();
    }
}

SciViEditor.prototype.extendNodes = function ()
{
    this.editor.nodes.forEach((node) => {
        if (!node.syncSettings) {
            var nodeProto = this.components[node.title];
            node.syncSettings = nodeProto.syncSettings;
        }
        if (node.data.subTitle) { // FIXME: this is deprecated!!!
            $("#t" + node.id).val(node.data.subTitle);
            $("#t" + node.id).show();
        }
    });
}

SciViEditor.prototype.process = async function ()
{
    function dumpToArray(nodes)
    {
        var result = [];
        for (key in nodes) {
            if (nodes.hasOwnProperty(key))
                result.push(nodes[key]);
        }
        return result;
    }

    function getSourceNodes(nodes, node, remRec)
    {
        var result = [];
        for (var i = 0, n = node.inputs.length; i < n; ++i) {
            if (node.inputs[i].connections.length > 0) {
                var src = nodes[node.inputs[i].connections[0].node];
                if (!remRec || src.position[0] < node.position[0] || (src.position[0] === node.position[0] && src.position[1] < node.position[1]))
                    result.push(src);
            }
        }
        return result;
    }

    function getMaxRank(nodes)
    {
        var result = -1;
        for (var i = 0, n = nodes.length; i < n; ++i) {
            if (nodes[i].rank === undefined)
                return undefined;
            else if (nodes[i].rank > result)
                result = nodes[i].rank;
        }
        return result;
    }

    var dfd = this.editor.toJSON();
    var nodes = dumpToArray(dfd.nodes);
    var rankedNodes = 0;
    var n = nodes.length;
    var removeRecursives = false;
    var runs = 1;
    while (rankedNodes < n) {
        var hasCycle = true;
        for (var i = 0; i < n; ++i) {
            if (nodes[i].rank !== undefined)
                continue;
            var srcNodes = getSourceNodes(dfd.nodes, nodes[i], removeRecursives);
            if (srcNodes.length === 0) {
                nodes[i].rank = 0;
                ++rankedNodes;
                hasCycle = false;
            } else {
                var mr = getMaxRank(srcNodes);
                if (mr !== undefined) {
                    nodes[i].rank = mr + 1;
                    ++rankedNodes;
                    hasCycle = false;
                }
            }
        }
        removeRecursives = hasCycle;
        if (hasCycle) runs = 2;
    }

    nodes.sort((a, b) => a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0);

    // process each node
    for(var r = 0; r < runs; ++r) {
        for (var i = 0; i < n; ++i) 
        {
            let node = this.getNodeByID(nodes[i].id);
            var inputs = [];
            for (var j = 0, m = nodes[i].inputs.length; j < m; ++j) 
            {
                if (nodes[i].inputs[j].connections.length > 0) {
                    var srcNodeID = nodes[i].inputs[j].connections[0].node;
                    var srcOutputID = nodes[i].inputs[j].connections[0].output;
                    var srcNode = this.getNodeByID(srcNodeID);
                    if (srcNode.outputData)
                        inputs.push([srcNode.outputData[srcOutputID]])
                    else
                        inputs.push([null]);
                } else 
                    inputs.push([]);
            }

            var outputs = [];
            for (var j = 0, m = nodes[i].outputs.length; j < m; ++j)
                outputs.push(null);
            //console.log('call worker for', nodes[i].title, 'with input:', inputs)
            await this.components[nodes[i].title].worker(node, inputs, outputs);

            node.outputData = outputs;
        }
    }
}

SciViEditor.prototype.viewportContainer = function ()
{
    return document.getElementById("scivi_viewport");
}

SciViEditor.prototype.placeVisual = function (desiredDepth, currentDepth, rootContainer, visualContainers, conID, forceDir)
{
    var dir = forceDir === undefined ? (currentDepth % 2 === 0 ? "vertical" : "horizontal") : forceDir;
    var d1, d2;
    var id1 = "_" + conID + "_1";
    var id2 = "_" + conID + "_2";
    conID[0]++;
    d1 = $("<div class='split split-" + dir + "' id='" + id1 + "'>");
    d2 = $("<div class='split split-" + dir + "' id='" + id2 + "'>");

    rootContainer.appendChild(d1[0]);
    rootContainer.appendChild(d2[0]);

    Split(["#" + id1, "#" + id2], {
        gutterSize: 8,
        sizes: [50, 50],
        minSize: 0,
        direction: dir,
        onDrag: () => { window.dispatchEvent(new Event("resize")); }
    });

    if (desiredDepth == currentDepth) {
        visualContainers.push(d1[0]);
        visualContainers.push(d2[0]);
    } else {
        this.placeVisual(desiredDepth, currentDepth + 1, d1[0], visualContainers, conID, forceDir);
        this.placeVisual(desiredDepth, currentDepth + 1, d2[0], visualContainers, conID, forceDir);
    }
}

SciViEditor.prototype.addVisualToViewport = function (el, pos, forceDir)
{
    const vp = this.viewportContainer();
    while (vp.firstChild)
        vp.removeChild(vp.firstChild);
    el.splitIndex = pos[1];
    this.visuals.push(el);
    this.visuals.sort((e1, e2) => { return e1.splitIndex > e2.splitIndex ? 1 : -1; });
    if (forceDir === "vertical" || (forceDir === undefined && this.forceDir === "vertical")) {
        for (let i = 0, n = this.visuals.length; i < n; ++i)
            vp.appendChild(this.visuals[i]);
        let h = 0;
        for (let i = 0, n = this.visuals.length; i < n; ++i) {
            if (!this.visuals[i].style.height)
                h += $(this.visuals[i].firstChild).outerHeight(true);
        }
        for (let i = 0, n = this.visuals.length; i < n; ++i) {
            if (this.visuals[i].style.height)
                this.visuals[i].style.height = "calc(100% - " + h + "px)";
        }
    } else if (forceDir === "stack") {
        const d = $("<div style='overflow: auto; height: 100%'>");
        for (let i = 0, n = this.visuals.length; i < n; ++i)
            d[0].appendChild(this.visuals[i]);
        vp.appendChild(d[0]);
    } else {
        if (this.visuals.length == 1)
            vp.appendChild(el);
        else
        {
            const visualContainers = [];
            this.placeVisual(Math.ceil(Math.log(this.visuals.length) / Math.log(2)), 1, vp, visualContainers, [0], forceDir);
            for (let i = 0, n = this.visuals.length; i < n; ++i)
                visualContainers[i].appendChild(this.visuals[i]);
        }
    }
    if (forceDir !== undefined)
        this.forceDir = forceDir;
    window.dispatchEvent(new Event("resize"));
}

SciViEditor.prototype.selectTab = function (index)
{
    const vp = this.viewportContainer();
    const tabBar = vp.firstChild;
    for (let i = 0, n = this.visuals.length; i < n; ++i) {
        if (i === index) {
            tabBar.children[i].classList.add("scivi_tab_selected");
            this.visuals[i].style.visibility = "visible";
            this.visuals[i].style.removeProperty("height");
            this.visuals[i].dispatchEvent(new CustomEvent("scivi:tabopen",
                                                          { detail: { tabIndex: i },
                                                            bubbles: true,
                                                            cancelable: true }));
        } else {
            tabBar.children[i].classList.remove("scivi_tab_selected");
            this.visuals[i].style.visibility = "hidden";
            this.visuals[i].style.height = "0px";
        }
    }
}

SciViEditor.prototype.addTabToViewport = function (el, pos, name)
{
    const vp = this.viewportContainer();
    while (vp.firstChild)
        vp.removeChild(vp.firstChild);
    const tabBar = $("<div class='scivi_tabbar'>");
    vp.appendChild(tabBar[0]);
    el.splitIndex = pos[0];
    el.tabName = name;
    this.visuals.push(el);
    this.visuals.sort((e1, e2) => { return e1.splitIndex > e2.splitIndex ? 1 : -1; });
    for (let i = 0, n = this.visuals.length; i < n; ++i) {
        const tab = $("<button class='scivi_tab'>");
        tab.click(() => { this.selectTab(i); });
        tab.text(this.visuals[i].tabName);
        tabBar.append(tab);
        vp.appendChild(this.visuals[i]);
    }
    this.selectTab(0);
}

SciViEditor.prototype.clearViewport = function ()
{
    var vp = this.viewportContainer();
    while (vp.firstChild)
        vp.removeChild(vp.firstChild);
    this.visuals = [];
    this.forceDir = undefined;

    // FIXME: the following COMMENTED OUT code is actually not useless, as some artifacts tend to pop up in the body,
    // probably because of jquery. So you should debug this and fix properly. Of course, NO new artifacts should pop
    // up in the body during the visualisation process. Everything should stay local in the viewport container.
    // Also, now error message dialog (if any) is teleported to the body, and if deleted, can never reappear,
    // which is positively bad structure.
    //
    // var body = document.querySelectorAll("body")[0];
    // for (var i = 0; i < body.children.length;) {
    //     if (body.children[i].id !== "embrace")
    //         body.removeChild(body.children[i]);
    //     else
    //         ++i;
    // }
}

SciViEditor.prototype.getNodeByID = function (nodeID)
{
    return this.editor.nodes.find ((node) => node.id === nodeID);
}

SciViEditor.prototype.updateWidgets = function (node)
{
    if (this.selectedNode && node.id === this.selectedNode.id)
        this.selectNode(node);
}

SciViEditor.prototype.runButtonName = function (mode)
{
    switch (mode) {
        case VISUALIZATION_MODE:
            return "Visualize ▶";

        case IOT_PROGRAMMING_MODE:
            return "Upload ▶";

        case MIXED_MODE:
            return "Run ▶";
    }
    return "Visualize ▶";
}

SciViEditor.prototype.escapeHTML = function (text)
{
    var map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' };
    return text.replace(/[&<>"']/g, (m) => { return map[m]; });
}

SciViEditor.prototype.showError = function (err)
{
    console.log(err);
    if ($("#scivi_error").hasClass("ui-dialog-content"))
        return;
    $("#scivi_error_text").html(this.escapeHTML(err));
    var dlg = $("#scivi_error").dialog({
        modal: true,
        buttons: {
            Ok: () => {
                $("#scivi_error").dialog("close");
            }
        }
    });
    $("#scivi_error").dialog("open");
    var dp = dlg.parent();
    dp.css("background", "#FBDAC9").css("border", "1px solid #3F3F3F");
    dp.find(".ui-dialog-buttonpane").css("background", "#FBDAC9").css("border-top", "1px solid #3F3F3F");
    dp.find(".ui-dialog-titlebar").css("background", "#FF4D00").css("color", "#FFFFFF");
    dp.find(".ui-button").css("border", "1px solid #3F3F3F");
}

SciViEditor.prototype.showSpinner = function (i)
{
    $(`#spinner_${i}`).css("display", "flex");
}

SciViEditor.prototype.hideSpinner = function (i)
{
    $(`#spinner_${i}`).css("display", "none");
}

SciViEditor.prototype.instEdgeNode = function (device, uid, guid, index, count)
{
    const container = $("#scivi_node_editor")[0];
    const x = (container.clientWidth / 2 - this.editor.view.transform.x) / this.editor.view.transform.k;
    const y = (container.clientHeight / 2 - this.editor.view.transform.y) / this.editor.view.transform.k;
    const h = 50;
    var node = this.createNodeFromProto(this.componentsByUID[uid], [x, y - h * count / 2.0 + h * index]);
    node.settingsVal[settingName] = { device: device, guid: guid };
}

SciViEditor.prototype.commStateChanged = function ()
{
    // var n = 0;
    // Object.keys(this.commsReconnects).forEach((key) => {
    //     if (this.commsReconnects[key] > 0)
    //         ++n;
    // });
    // if (n === 1)
    //     this.showSpinner(VIS_SPINNER);
    // else if (n === 0)
    //     this.hideSpinner(VIS_SPINNER);
}

SciViEditor.prototype.startComm = function (address, addressCorrespondences, eon = null)
{
    var ws = new WebSocket(address);
    this.comms[address] = ws;
    this.addressCorrespondences[address] = addressCorrespondences;
    if (this.commsReconnects[address] === undefined)
        this.commsReconnects[address] = 10;
    this.commStateChanged();
    Object.keys(addressCorrespondences).forEach((key) => {
        var cor = addressCorrespondences[key];
        if (cor) {
            for (var j = 0, n = cor.length; j < n; ++j) {
                var isInput = cor[j][1];
                if (isInput) {
                    var dfdNodeID = cor[j][0];
                    var dfdNode = this.getNodeByID(dfdNodeID);
                    dfdNode.data.txAddress = address;
                }
            }
        }
    });
    ws.onopen = (evt) => {
        console.log("WebSocket open on " + address);
        this.commsReconnects[address] = -1;
        if (eon) {
            ws.send(Uint8Array.from(eon));
        }
        this.commStateChanged();
    };
    ws.onclose = (evt) => {
        console.log("WebSocket close on " + address);
        delete this.comms[address];
    };
    ws.onerror = (evt) => {
        console.log(evt);
        var rc = this.commsReconnects[address];
        if (rc > 0) {
            --rc;
            this.commsReconnects[address] = rc;
            setTimeout(() => this.startComm(address, addressCorrespondences, eon), 100);
        } else {
            this.commStateChanged();
        }
    };
    ws.onmessage = (evt) => {
        var msg = JSON.parse(evt.data);
        if (msg.bus !== undefined) {
            // Message contains bus description from the Edge device.
            console.log(msg);
            ws.close();
        } else {
            // Message contains values computed on the remote.
            Object.keys(msg).forEach((key) => {
                var cor = addressCorrespondences[key];
                if (cor)
                {
                    for (var j = 0, n = cor.length; j < n; ++j) {
                        var isInput = cor[j][1];
                        if (!isInput) // Means isOutput
                        {
                            var dfdNodeID = cor[j][0];
                            var dfdNode = this.getNodeByID(dfdNodeID);
                            var socketNmb = cor[j][2]; // Means gate (output or input) id in dfdNode
                            if (!dfdNode.data.outputDataPool)
                                dfdNode.data.outputDataPool = [];
                            let l = dfdNode.data.outputDataPool.length;
                            if (l == 0 || 
                                dfdNode.data.outputDataPool[l - 1][socketNmb])
                            {
                                var new_outputs = [];
                                for(var i = 0; i < dfdNode.outputs.length; ++i)
                                    new_outputs.push(null);
                                dfdNode.data.outputDataPool.push(new_outputs);
                                l++;
                            }
                            var last_outputs = dfdNode.data.outputDataPool[l - 1];
                            last_outputs[socketNmb] = msg[key];
                        }
                    }
                }
            });
            this.process();
        }
    };
}

SciViEditor.prototype.transmitInput = function (address, nodeID, socketID, value)
{
    var ws = this.comms[address];
    var isConnected = this.commsReconnects[address] === -1;
    if (ws && isConnected) {
        var addressCorrespondences = this.addressCorrespondences[address];
        var keys = Object.keys(addressCorrespondences);
        for (var i = 0, n = keys.length; i < n; ++i) {
            var cor = addressCorrespondences[keys[i]];
            if (cor) {
                for (var j = 0, m = cor.length; j < m; ++j) {
                    if (cor[j][0] === nodeID && cor[j][1] && cor[j][2] === socketID) {
                        var msg = {};
                        msg[keys[i]] = value;
                        ws.send(JSON.stringify(msg));
                        break;
                    }
                }
            }
        }
    }
}

SciViEditor.prototype.cleanupComms = function ()
{
    Object.keys(this.comms).forEach((key) => this.comms[key].close());
    this.comms = {};
    this.commsReconnects = {};
    this.addressCorrespondences = {};
    this.editor.nodes.forEach((node) => node.data.outputDataPool = []);
}

/*SciViEditor.prototype.changeOntoBusAddress = function (settingName, settingID, nodeID)
{
    var device = $("#d_" + settingID.toString() + "_" + nodeID.toString()).get(0).valueAsNumber;
    var guid = $("#g_" + settingID.toString() + "_" + nodeID.toString()).get(0).valueAsNumber;
    var node = this.getNodeByID(nodeID);
    node.data.settingsVal[settingName] = { device: device, guid: guid };
    node.data.settingsChanged[settingName] = true;
}

SciViEditor.prototype.pingByOntoBusAddress = function (settingName, settingID, nodeID)
{
}*/

SciViEditor.prototype.saveFile = function (data, fileName, fileExt, fileType, shouldRequestName)
{
    if (shouldRequestName)
        fileName = prompt("Enter name of file to save", fileName);
    if (!fileName)
        return;
    if (!fileName.includes("."))
        fileName += fileExt;
    FileSaver.saveAs(new Blob([ data ], {type: fileType}), fileName);
}

SciViEditor.prototype.getCookieValue = function (name)
{
    const regex = new RegExp(`(^| )${name}=([^;]+)`);
    const match = document.cookie.match(regex);
    if (match)
        return match[2];
    return null;
}

SciViEditor.prototype.callAPI = function (dfdNodeID, apiID, ...inputs)
{
    const call = { exe: this.getCookieValue("exe"), caller: dfdNodeID, api: apiID, inputs: inputs };
    const response = { resolve: null, reject: null };
    const result = new Promise((resolve, reject) => { response.resolve = resolve; response.reject = resolve; });
    const responseKey = `${dfdNodeID}::${apiID}`;
    const oldResponse = this.apiResponses[responseKey];
    if (oldResponse !== undefined)
        oldResponse.reject();
    this.apiResponses[responseKey] = response;
    this.command_socket.send(JSON.stringify(call));
    return result;
}

SciViEditor.prototype.parseAPIType = function (output, type)
{
    switch (type.toString()) {
        case "JSON":
            return JSON.parse(output);

        case "String":
            return output;

        case "":
            return null;

        default:
            console.warn(`Unsupported API type: <${type}>`);
            return undefined;
    }
}

SciViEditor.prototype.parseAPITypes = function (outputs, types)
{
    if (Array.isArray(outputs)) {
        let result = [];
        for (let i = 0; i < outputs.length; ++i)
            result.push(this.parseAPIType(outputs[i], types[i]));
        return result;
    } else {
        return this.parseAPIType(outputs, types);
    }
}
